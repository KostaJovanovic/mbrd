// The wallpaper (research/wallpaper-graphics-2026-10-20.md): photos that come
// in part by part from the window's left and right edges, once all of one has
// loaded, chosen and tinted by the board's palette, fixed to the window under
// the paper grain. Only the one a board shows is fetched. On at Softish unless
// turned off, off at Middle and Harsh unless turned on. The arithmetic is
// wallpaper-pieces.ts. A phone gets some of the parts in its corners, or behind
// the Feed's title (wallpaper-phone.ts). This reads the page, owns #wallpaper, and takes a board's
// own picture in. initWallpaper() wires it; nothing touches document at import.

import { board, bus, commit, setSetting, notUsersBoard } from '../state.ts';
import { oklch, type OKLCh } from '../color.ts';
import { busy, toast } from '../notify.ts';
import { addFile, assetURL, derivedFile, getAsset } from '../storage/assets.ts';
import { currentBoardId, onThisBoard } from '../storage/storage.ts';
import { surface, surfaceToPicture, type Surface } from '../canvas/surface.ts';
import { awaitFineMatte, cutout, matteAvailable } from '../canvas/matte.ts';
import { customLayout, customNumber, edgeShare, familyOf, FAMILY_ACCENT, phoneFit, PHONE_ALONG, photoURL, pieceByName, tierSwitch, pieceFor, wallpaperTones, PALETTE_PIECE, TONES, type Family } from './wallpaper-pieces.ts';
import { PHOTOS, type PhotoPart } from './wallpaper-photos.ts';
import { PHONE, type PhoneEnd, type PhonePart } from './wallpaper-phone.ts';
import { MAX_CUSTOM_PARTS, type Wallpaper } from '../board-model.ts';
import { BASE_ZOOM, onSmallScreen, type Viewport } from '../canvas/viewport.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** How long a side takes to leave; matches .wp-side.is-leaving in wallpaper.css. */
const LEAVE_MS = 520;
/** The ids of the filters that tone a board's own picture and tint the photos (see paintTones()). */
const TONE_FILTER = 'wp-tone', TINT_FILTER = 'wp-tint';
/** How much of the board's tones the photos take on: enough to belong, their own colours still theirs. */
const TINT = 0.4;
/** The long edge an upload is kept at. An edge piece never needs more. */
const KEEP_EDGE = 1600;
/** Alpha below this is background, when an upload is cropped to its subject. */
const CROP_ALPHA = 16;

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
const customParts = (name: string) => (board.wallpaper.customs.find(c => c.n === customNumber(name))?.parts ?? []).filter(hash => !!getAsset(hash));

/** The 'settings' event this sends is what repaints. A board coloured to match
 *  its piece follows it to the next one, and back to its own colours with none. */
export function setChosenWallpaper(name: string) {
  const next = pieceByName(name);
  // Colours first: the setting's event is what repaints the panel, and its
  // switch reads the colours against the new piece.
  if (wallpaperMatched()) pigment?.match(next ? FAMILY_ACCENT[next.family] : null);
  // Choosing one is wanting to see it: the tier's switch goes on with it.
  const key = tierSwitch(document.documentElement.dataset.whimsy);
  setSetting('wallpaper', { ...board.wallpaper, piece: next || customParts(name).length ? name : null, ...(key && { [key]: true }) });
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

/** Debug: the board in the chosen piece's family's colours, or back out of them. */
export function matchWallpaper(on: boolean) {
  const piece = pieceByName(chosenWallpaper());
  if (on && piece) pigment?.match(FAMILY_ACCENT[piece.family]);
  else if (!on) pigment?.match(null);
}

export function initWallpaper(viewport: Viewport, hooks?: PigmentHooks) {
  pigment = hooks ?? null;
  host = document.getElementById('wallpaper');
  if (!host) return;
  view = viewport;
  view.onChange(vp => {
    placeSides();
    // A phone's corners clear away while the board moves; a settle says so with one more change.
    host?.classList.toggle('is-moving', vp.moving && phoneShaped());
  });
  host.append(toneFilters());
  const root = document.documentElement;
  new MutationObserver(schedule).observe(root, {
    attributes: true,
    attributeFilter: ['data-whimsy', 'data-palette', 'data-scheme', 'data-board-mode', 'style', 'class'],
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

/** Whether the pieces belong on screen at all: the current tier's switch is on. */
function wanted(w: Wallpaper) {
  const root = document.documentElement;
  const key = tierSwitch(root.dataset.whimsy);
  return !!key && w[key] && (root.dataset.boardMode !== 'mobile' || phoneShaped());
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
    const key = `${w.piece}:${own.join()}:${w.tone}${where}`;
    if (key === shown || held()) return;
    const parts = await customPhoto(key, own, w.tone, onPhone);
    if (mine === gen) swap(parts ? key : '', parts, on);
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
type Want = { url: string, at: PhotoPart | null, className: string, corner?: Corner };
type Part = { imgs: HTMLImageElement[], at: PhotoPart | null, corner?: Corner };

/** What is being fetched, so the many refreshes a look change asks for wait on one load. */
let fetching: { key: string, parts: Promise<Part[] | null> } | null = null;

/** A picture's parts with every image decoded, or null when one would not load:
 *  nothing moves before all of it can be drawn. */
function load(key: string, wants: Want[]) {
  if (fetching?.key === key) return fetching.parts;
  const parts = wants.map(({ url, at, className, corner }) => ({
    at,
    corner,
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

const photo = (name: string) => load(name, PHOTOS[name][2].map((at, i) => ({ url: photoURL(name, i), at, className: 'wp-photo' })));

/** What a phone shows of a picture, and so all that it fetches: the foot's parts, then the top's. */
const phonePhoto = (key: string, name: string) => load(key, PHONE[name].flatMap((end, n) => end[4].map((part): Want => (
  { url: photoURL(name, part[0]), at: null, className: 'wp-photo', corner: { end, which: n ? 'top' : 'foot', part } }))));

/** A board's own wallpaper, laid out once its pictures' shapes are known. The big one is drawn last, so it lies on top. */
async function customPhoto(key: string, hashes: string[], tone: boolean, onPhone: boolean): Promise<Part[] | null> {
  const className = tone ? 'wp-photo is-toned' : 'wp-photo is-own';
  const loaded = await load(key, hashes.map(hash => ({ url: assetURL(hash) || '', at: null, className })));
  if (!loaded) return null;
  const { parts, phone } = customLayout(loaded.map(({ imgs: [img] }) => img.naturalWidth / (img.naturalHeight || 1)));
  if (!onPhone) return loaded.map((part, i) => ({ ...part, at: parts[i] })).reverse();
  return phone.flatMap((end, n) => end[4].map((part): Part => ({
    // The same picture can be at both ends, and an element only in one place.
    imgs: loaded[part[0]].imgs.map(img => { const own = document.createElement('img'); own.className = className; own.alt = ''; own.src = img.src; return own; }),
    at: null, corner: { end, which: n ? 'top' : 'foot', part },
  })));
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
  for (const side of sides) {
    side.classList.add('is-leaving', 'is-out');
    setTimeout(() => side.remove(), LEAVE_MS + 200);
  }
  sides = [];
  if (!parts?.length) return;
  // Each piece's own rest angle, the angle it comes in at and how long it takes:
  // all start together, they land one after another, and then they are still.
  const rand = seeded(seed + key);
  // Eight parts land in about the time of four.
  const step = Math.min(0.32, 1.1 / Math.max(parts.length - 1, 1));
  const motion = parts.map(({ at, corner }, i) => {
    // A photo cut off at the window's edge has nothing past it, so it rests straight.
    const swing = !corner && at?.[7] ? 3.5 : 0;
    const rest = (rand() * 2 - 1) * swing;
    return {
      rest,
      from: rest - (5 + rand() * 6),
      dur: 1.1 + (at?.[6] ?? i) * step + rand() * 0.2,
      leave: i * 0.05,
    };
  });
  for (const [s, which] of ['wp-left', 'wp-right'].entries()) {
    const side = document.createElement('div');
    side.className = `wp-side ${which} is-out${phoneShaped() ? ' wp-phone' : ''}`;
    parts.forEach((part, i) => {
      const m = motion[i];
      const item = document.createElement('div');
      item.className = part.corner?.which === 'top' ? 'wp-piece is-top' : 'wp-piece';
      item.style.setProperty('--wp-rest', `${m.rest.toFixed(2)}deg`);
      item.style.setProperty('--wp-from', `${m.from.toFixed(2)}deg`);
      item.style.setProperty('--wp-dur', `${m.dur.toFixed(2)}s`);
      item.style.setProperty('--wp-turn-in', `${(i * step).toFixed(2)}s`);
      item.style.setProperty('--wp-leave', `${m.leave.toFixed(2)}s`);
      item.append(part.imgs[s]);
      side.append(item);
    });
    // Under the Feed's title and over the paper; #wallpaper holds nothing else.
    on.append(side);
    sides.push(side);
  }
  laid = parts.map(p => p.at);
  corners = parts.map(p => p.corner ?? null);
  placeParts();
  measure(motion.map(m => m.rest));
  placeSides(true);
  // Two frames: the first lays the pieces out where they start, the second lets
  // them go, so the transition has a from to run from.
  const enter = sides;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    for (const side of enter) side.classList.remove('is-out');
  }));
}

/** Where each part on the edges lies, in the order of the pieces in a side. */
let laid: (PhotoPart | null)[] = [];
/** The same for a phone's. */
let corners: (Corner | null)[] = [];

/**
 * Each part put where its picture has it, and its pivot with it. The sheet they
 * are given on (600 by 1000) covers the side's box, so a unit is the larger of
 * the two scales and the sheet is centred vertically.
 */
function placeParts() {
  if (corners.some(Boolean)) { placeCorners(); return; }
  for (const side of sides) {
    const w = side.clientWidth, h = side.clientHeight;
    const scale = Math.max(w / 600, h / 1000);
    fit = { w, scale };
    const top = (h - 1000 * scale) / 2;
    const px = (units: number, from = 0) => `${(units * scale + from).toFixed(1)}px`;
    side.querySelectorAll<HTMLElement>('.wp-piece').forEach((item, i) => {
      const at = laid[i], img = item.firstElementChild;
      if (at && img instanceof HTMLElement) {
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
  for (const side of sides) {
    side.querySelectorAll<HTMLElement>('.wp-piece').forEach((item, i) => {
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
      img.style.scale = over ? '1 -1' : '';
    });
  }
}

let view: Viewport | null = null;
/** A side's width and the art's px per sheet unit, kept by placeParts() so a zoom frame reads no layout. */
let fit = { w: 0, scale: 1 };
/** How far the art on the edges reaches at rest, in the sheet's units, or null on a phone. */
let extent: { far: number } | null = null;

/** The art's farthest x across its parts, each turned to its rest angle about its pivot. */
function measure(rests: number[]) {
  let far = -Infinity;
  laid.forEach((at, i) => {
    if (!at) return;
    const [left, top, w, h, px, py] = at;
    const turn = rests[i] * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn);
    for (const x of [left, left + w]) {
      for (const y of [top, top + h]) far = Math.max(far, px + (x - px) * cos - (y - py) * sin);
    }
  });
  extent = Number.isFinite(far) ? { far } : null;
}

/**
 * Each side slid along so the art takes as much of the window as the zoom
 * gives it (edgeShare()): out past the edge as the board is zoomed in, back
 * in as it is zoomed out, but never further in than where the piece is drawn
 * to sit, so zoomed out each piece reaches as far as its own drawing does.
 * At Full the sides glide there; `snap` (new pieces, a resize) and every
 * other tier put them there at once.
 */
function placeSides(snap = false) {
  if (!view || !sides.length) return;
  // A phone's corners stay where they are at every zoom.
  if (phoneShaped()) {
    cancelAnimationFrame(gliding);
    gliding = shiftNow = shiftTo = 0;
    if (snap) paintShift();
    return;
  }
  const room = edgeShare(view.zoom / BASE_ZOOM) * innerWidth;
  const far = extent ? extent.far * fit.scale : fit.w;
  shiftTo = Math.min(room - far, 0);
  if (snap || !glides()) {
    cancelAnimationFrame(gliding);
    gliding = 0;
    shiftNow = shiftTo;
    paintShift();
    return;
  }
  if (!gliding) { lastFrame = performance.now(); gliding = requestAnimationFrame(glide); }
}

/** The shift on screen and the one the zoom asks for, in px; apart only during a glide. */
let shiftNow = 0, shiftTo = 0;
let gliding = 0;
let lastFrame = 0;
/**
 * The glide's time constant, in seconds. Each frame closes the same share of
 * what is left, so one wheel step eases out as the pieces' entrance does,
 * settling in about the same 1.2s, and a pinch or a trackpad, which move the
 * target every frame, are followed smoothly with no restart on each one.
 */
const GLIDE_TAU = 0.25;
let stillMotion: MediaQueryList | null = null;

function glides() {
  stillMotion ??= matchMedia('(prefers-reduced-motion: reduce)');
  return document.documentElement.dataset.quality === 'full' && !stillMotion.matches;
}

function glide(now: number) {
  // A frame's stamp can come before the performance.now() that started the glide.
  const dt = Math.min(0.064, Math.max(0, now - lastFrame) / 1000);
  lastFrame = now;
  shiftNow += (shiftTo - shiftNow) * (1 - Math.exp(-dt / GLIDE_TAU));
  // The last pixel lands at once: an exponential's tail creeps on for seconds unseen.
  if (Math.abs(shiftTo - shiftNow) < 0.75) shiftNow = shiftTo;
  paintShift();
  gliding = shiftNow === shiftTo ? 0 : requestAnimationFrame(glide);
}

/** Written as each side's own transform, not a variable, so a frame restyles two boxes and not the art inside them. */
function paintShift() {
  const x = `translateX(${shiftNow.toFixed(1)}px)`;
  for (const side of sides) side.style.transform = side.classList.contains('wp-right') ? `scaleX(-1) ${x}` : x;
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
  const paper = readColour('--paper');
  const accent = readColour('--accent');
  if (!paper || !accent) return null;
  const dark = document.documentElement.dataset.scheme === 'dark';
  // The tones follow the fade frame by frame; the family is the one it is
  // heading for, so the pieces can swap as it starts rather than as it ends.
  const family = familyOf(readColour('--accent', true) ?? accent);
  return { family, values: wallpaperTones(paper, accent, dark) };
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

/** The two filters: a board's own picture in the tones outright, and the photos
 *  with a share of them over their own colours. */
function toneFilters(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'wp-defs');
  svg.setAttribute('aria-hidden', 'true');
  funcs = [];
  svg.append(toneFilter(TONE_FILTER, 1), toneFilter(TINT_FILTER, TINT));
  return svg;
}

/** Greyscale by luminance, each channel mapped through the tones, and that laid over the picture at `share`. */
function toneFilter(id: string, share: number): SVGFilterElement {
  const make = (name: string, attrs: Record<string, string>) => {
    const el = document.createElementNS(SVG_NS, name);
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
    return el;
  };
  const filter = document.createElementNS(SVG_NS, 'filter');
  filter.id = id;
  // The picture's own box: the default adds a tenth all round for nothing.
  for (const [key, value] of Object.entries({ 'color-interpolation-filters': 'sRGB', x: '0', y: '0', width: '1', height: '1' })) filter.setAttribute(key, value);
  const row = '0.2126 0.7152 0.0722 0 0';
  const transfer = make('feComponentTransfer', { result: 'toned' });
  for (const name of ['feFuncR', 'feFuncG', 'feFuncB']) {
    const fn = make(name, { type: 'table' });
    funcs.push(fn);
    transfer.append(fn);
  }
  filter.append(make('feColorMatrix', { type: 'matrix', values: `${row} ${row} ${row} 0 0 0 1 0` }), transfer);
  if (share < 1) {
    filter.append(make('feComposite', { in: 'toned', in2: 'SourceGraphic', operator: 'arithmetic', k1: '0', k2: String(share), k3: String(1 - share), k4: '0' }));
  }
  return filter;
}

// ---------------------------------------------------------------------------
// The board's own wallpapers
// ---------------------------------------------------------------------------

/**
 * Ask for pictures and cut the subject out of each. They go into the board's
 * own wallpaper on screen, or with none on screen into a new one, and on into
 * another once it is full. One with no subject to cut is left out and said so.
 */
export async function addWallpaperPictures() {
  if (notUsersBoard()) return;
  const same = onThisBoard();
  const files = await pickPictures();
  if (!files.length) return;
  if (!matteAvailable()) { toast('This browser cannot cut a picture out of its background', 'error'); return; }
  // What is cut here is kept, so the better model is waited for the first time.
  const model = busy('Fetching the cut-out model');
  try { await awaitFineMatte(share => model.step(Math.round(share * 100), 100)); } finally { model.end(); }
  const job = busy('Cutting out');
  const cut: string[] = [];
  const failed: string[] = [];
  try {
    for (const [i, file] of files.entries()) {
      job.step(i, files.length);
      const made = await cutOut(file);
      if (made) cut.push(await addFile(derivedFile(made, 'wallpaper')));
      else failed.push(file.name);
    }
  } finally {
    job.end();
  }
  if (!(await same())) return;
  if (cut.length) addToCustoms(cut);
  if (failed.length) toast(failed.length === 1 ? `No subject found to cut out of ${failed[0]}` : `No subject found to cut out of ${failed.length} pictures`, 'error');
}

/** A picture's subject alone, trimmed, or null when it cannot be read or has none. */
async function cutOut(file: File): Promise<Blob | null> {
  const face = await decode(file);
  if (!face || !(await cutout(face.surface, face.w, face.h))) return null;
  return encode(cropToSubject(face.surface, face.w, face.h));
}

function addToCustoms(hashes: string[]) {
  const customs = board.wallpaper.customs.map(c => ({ n: c.n, parts: [...c.parts] }));
  let open = customs.find(c => c.n === customNumber(board.wallpaper.piece));
  for (const hash of hashes) {
    if (!open || open.parts.length >= MAX_CUSTOM_PARTS) {
      open = { n: Math.max(0, ...customs.map(c => c.n)) + 1, parts: [] };
      customs.push(open);
    }
    if (!open.parts.includes(hash)) open.parts.push(hash);
  }
  if (!open) return;
  const key = tierSwitch(document.documentElement.dataset.whimsy);
  setWallpaper({ ...board.wallpaper, customs, piece: `custom-${open.n}`, ...(key && { [key]: true }) },
    hashes.length > 1 ? 'Add wallpaper pictures' : 'Add a wallpaper picture');
}

/** Take away the board's own wallpaper on screen, back to the palette's pick. */
export function removeCustomWallpaper() {
  const n = customNumber(chosenWallpaper());
  if (n) setWallpaper({ ...board.wallpaper, piece: null, customs: board.wallpaper.customs.filter(c => c.n !== n) }, `Remove Custom ${n}`);
}

/** One undo step for any change to the record. */
export function setWallpaper(next: Wallpaper, label: string) {
  const prev = { ...board.wallpaper };
  commit(label, () => setSetting('wallpaper', next), () => setSetting('wallpaper', prev));
}

function pickPictures(): Promise<File[]> {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = true;
    input.addEventListener('change', () => resolve([...input.files ?? []]), { once: true });
    input.addEventListener('cancel', () => resolve([]), { once: true });
    input.click();
  });
}

/** The picture on a surface, at most KEEP_EDGE on its long side. */
async function decode(file: File): Promise<{ surface: Surface, w: number, h: number } | null> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return null;
  }
  const scale = Math.min(1, KEEP_EDGE / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale)), h = Math.max(1, Math.round(bitmap.height * scale));
  const face = surface(w, h);
  if (!face) { bitmap.close(); return null; }
  face.ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  return { surface: face, w, h };
}

/** The cut-out trimmed to the bounds of what the matte kept, with a little air, its cut side to the left. */
function cropToSubject(face: Surface, w: number, h: number): Surface {
  let data: Uint8ClampedArray;
  try {
    data = face.ctx.getImageData(0, 0, w, h).data;
  } catch {
    return face;
  }
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] < CROP_ALPHA) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < x0 || y1 < y0) return face;
  const pad = Math.round(Math.max(w, h) * 0.01);
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
  x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
  const out = surface(x1 - x0 + 1, y1 - y0 + 1);
  if (!out) return face;
  // A subject that runs off its photo ends in a straight cut: turned over when
  // the longer one is on the right, since the left lies on the window's edge.
  let cut = 0;
  for (let y = 0; y < h; y++) cut += Number(data[(y * w + w - 2) * 4 + 3] > 127) - Number(data[(y * w + 1) * 4 + 3] > 127);
  if (cut > 0) { out.ctx.translate(x1 - x0 + 1, 0); out.ctx.scale(-1, 1); }
  out.ctx.drawImage(face.canvas, x0, y0, x1 - x0 + 1, y1 - y0 + 1, 0, 0, x1 - x0 + 1, y1 - y0 + 1);
  return out;
}

/** WebP, keeping the alpha a cut-out is made of. */
const encode = (face: Surface) => surfaceToPicture(face, 0.9, { jpeg: false });

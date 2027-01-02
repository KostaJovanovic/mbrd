// The wallpaper's arithmetic (research/wallpaper-graphics-2026-10-20.md): which
// family of pieces a palette gets, the tones they are painted in, and which
// arrangement a board lands on. Pure - colours in, strings out - so it is tested
// with no browser; ui/wallpaper.ts reads the page and puts the answers on it.

import { colourName } from '../colour-words.ts';
import { hex, type OKLCh } from '../color.ts';
import { PHOTOS, type PhotoPart } from './wallpaper-photos.ts';
import type { PhoneEnd } from './wallpaper-phone.ts';
import type { WallpaperPart } from '../board-model.ts';
import type { Box } from './wallpaper-cut.ts';

/** The families, one per basic colour name colourName() gives. */
export const FAMILIES = [
  'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'brown', 'white', 'grey', 'black',
] as const;
export type Family = typeof FAMILIES[number];

/** The numbers of each family's pictures, lowest first. One taken out leaves a gap: a number is in people's boards. */
export const PIECES: Readonly<Record<string, readonly number[]>> = Object.freeze(Object.fromEntries(
  FAMILIES.map(f => [f, Object.keys(PHOTOS).filter(name => name.startsWith(`${f}-`)).map(name => Number(name.slice(f.length + 1)))]),
));

/** What a picture is called on screen: a name several share is numbered, `Magnolia-1` up, in the order of PHOTOS. */
export function photoName(photo: string): string {
  const name = PHOTOS[photo][0], same = Object.keys(PHOTOS).filter(other => PHOTOS[other][0] === name);
  return same.length > 1 ? `${name}-${same.indexOf(photo) + 1}` : name;
}

/** A pigment colourName() files under each family, well inside its band, for
 *  putting a board in a piece's colours by hand (Settings → Debug). */
export const FAMILY_ACCENT: Readonly<Record<Family, string>> = Object.freeze({
  red: '#c0392b', orange: '#d9731f', yellow: '#d4b20f', green: '#3f8f4a', blue: '#2f6fb3',
  purple: '#7b4bb3', pink: '#c45aa8', brown: '#7a4a24', white: '#f5f3ee', grey: '#8a8784', black: '#141216',
});

/** The piece a palette starts on in its own colours, by its `data-palette`
 *  ('' is Papyrus too), over the pick by board. Not one for Dynamic or a hand-set
 *  pigment, whose accent is the board's own. A palette absent here hashes. */
export const PALETTE_PIECE: Readonly<Record<string, string>> = Object.freeze({
  '': 'orange-1', papyrus: 'orange-1', neutral: 'white-1', absinthe: 'green-1', tearose: 'pink-7', orca: 'blue-5',
});

/** `pink-1` as its family and number, or null for a name no file answers to. */
export function pieceByName(name: string): { family: Family, n: number } | null {
  const m = /^([a-z]+)-(\d+)$/.exec(name);
  if (!m || !isFamily(m[1])) return null;
  const n = Number(m[2]);
  return PIECES[m[1]].includes(n) ? { family: m[1], n } : null;
}

/** Where a board's own pictures go on the sheet, by how many there are up to eight: x, y, width and height, the big low one
 *  first. The eight are where the built-in stones lie. */
const PLACES: readonly (readonly [number, number, number, number])[][] = [
  [[-70, 480, 470, 560]],
  [[-70, 590, 430, 450], [-60, 130, 310, 330]],
  [[-70, 610, 420, 430], [-70, 300, 290, 290], [-50, 40, 230, 230]],
  [[-64, 640, 390, 400], [-76, 330, 270, 260], [-45, 60, 220, 220], [180, 560, 220, 220]],
  [[-64, 670, 370, 385], [-73, 500, 246, 247], [-76, 270, 226, 208], [170, 610, 220, 220], [-41, 40, 200, 200]],
  [[-64, 690, 359, 374], [-73, 510, 246, 247], [-76, 280, 226, 208], [157, 640, 230, 227], [-41, 60, 190, 195], [80, 420, 180, 180]],
  [[-64, 690, 359, 374], [-73, 537, 246, 247], [-76, 321, 226, 208], [157, 653, 230, 227], [-41, 78, 188, 193], [58, 464, 186, 187], [58, 220, 150, 150]],
  [[-64, 690, 359, 374], [-73, 537, 246, 247], [-76, 321, 226, 208], [157, 653, 230, 227], [-41, 78, 188, 193], [58, 464, 186, 187], [58, 243, 149, 151], [91, -14, 161, 158]],
];

/**
 * A board's own wallpaper laid out from its pictures' shapes (width over
 * height, in the order they were added): each in a place of its own at that
 * place's area, or where `given` says it was put by hand, and which of them a
 * phone's corners get.
 */
export function customLayout(shapes: readonly number[], given: readonly WallpaperPart[] = []): { parts: PhotoPart[], phone: readonly [PhoneEnd, PhoneEnd] } {
  const places = PLACES[Math.min(shapes.length, PLACES.length) - 1] ?? [];
  const parts = shapes.map((_, i): PhotoPart => {
    // Past the eighth they share the places again, smaller and further in, behind the ones there. Three times
    // in is as far as the sheet goes, so past that they lie a little lower instead.
    const [x, y, w, h] = places[i] ?? places[i % 8].map((v, k) => (k > 1 ? v * 0.7 : Math.max(v, 0) + 60 * (Math.floor(i / 8) % 3) + (k && 45 * Math.floor(i / 24))));
    // A long thin one may outgrow its place by half, no more, or it would cross the whole side.
    const shape = shapes[i] || 1;
    const by = given[i]?.at;
    // Put there by hand, so it rests as it was left.
    if (by) return stockAt(given[i], shape, i) ?? [by[0], by[1], by[2], by[2] / shape, 0, by[1] + by[2] / shape * 0.6, i, 0];
    const k = Math.min(1, (w * 1.5) / Math.sqrt(w * h * shape), (h * 1.5) / Math.sqrt((w * h) / shape));
    const wide = Math.sqrt(w * h * shape) * k, high = Math.sqrt((w * h) / shape) * k;
    // Past the edge by the same share, and the first one always down to the foot.
    const left = x < 0 ? x * (wide / w) : x + (w - wide) / 2;
    const top = i ? y + (h - high) / 2 : y + h - high;
    return [left, top, wide, high, 0, top + high * 0.6, i, 1];
  });
  const end = (picked: number[]): PhoneEnd => {
    const p = picked.map(i => reach(parts[i], given[i]?.at?.[3]));
    // Never nothing: one put wholly past the edge would be sized by a zero.
    return [0, Math.max(40, ...p.map(q => q.right)), Math.min(...p.map(q => q.top)), Math.max(...p.map(q => q.foot)),
      picked.map(i => [i, parts[i][0], parts[i][1], parts[i][2], parts[i][3], given[i]?.at?.[3] ?? 0, given[i]?.flip ? 2 : 0])];
  };
  const n = parts.length;
  // Moved about by hand, which is at the foot and which at the top is read off where they are now.
  if (given.some(p => p.at)) {
    const down = parts.map((_, i) => i).sort((a, b) => (parts[b][1] + parts[b][3] / 2) - (parts[a][1] + parts[a][3] / 2));
    return { parts, phone: [end(down.slice(0, n < 3 ? 1 : n < 5 ? 2 : 3).sort((a, b) => b - a)), end(down.slice(n < 8 ? -1 : -2))] };
  }
  // Drawn last is on top, so the big one ends the list. One picture alone is in all four corners.
  const foot = n < 3 ? [0] : n === 3 ? [1, 0] : n === 4 ? [3, 0] : [1, 3, 0];
  const top = n < 3 ? [n - 1] : n === 3 ? [2] : n < 8 ? [Math.min(n - 1, 4) === 3 ? 2 : 4] : [4, 7];
  return { parts, phone: [end(foot), end(top)] };
}

/** One of the app's own cut-outs where it was put by hand, turning about the point it does in its own picture. Null for any
 *  other, and when the picture has been cut anew since and another shape has its number. */
function stockAt({ at, flip, from }: WallpaperPart, shape: number, i: number): PhotoPart | null {
  const m = /^(.+)-(\d+)$/.exec(from ?? '');
  const part = at && m && pieceByName(m[1]) && PHOTOS[m[1]][2][Number(m[2])];
  if (!part) return null;
  const [X, Y, W, H, px, py, , turns] = part;
  if (Math.abs(shape * H / W - 1) > 0.03) return null;
  const [x, y, w, turn] = at, h = w / shape, k = w / W, a = turn * Math.PI / 180;
  const dx = (px - X - W / 2) * k * (flip ? -1 : 1), dy = (py - Y - H / 2) * k;
  return [x, y, w, h, x + w / 2 + dx * Math.cos(a) - dy * Math.sin(a), y + h / 2 + dx * Math.sin(a) + dy * Math.cos(a), i, turns];
}

/** How far a part reaches once it is turned about its middle. */
export function reach([x, y, w, h]: readonly number[], turn = 0): { left: number, right: number, top: number, foot: number } {
  const a = turn * Math.PI / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  const wide = (w * c + h * s) / 2, high = (w * s + h * c) / 2;
  return { left: x + w / 2 - wide, right: x + w / 2 + wide, top: y + h / 2 - high, foot: y + h / 2 + high };
}

/** Where a built-in part lies once it has settled `rest` degrees about its pivot, as a place put by hand: about its middle. */
export function restingAt([x, y, w, h, px, py]: PhotoPart, rest: number): [number, number, number, number] {
  const a = rest * Math.PI / 180, dx = x + w / 2 - px, dy = y + h / 2 - py;
  return [px + dx * Math.cos(a) - dy * Math.sin(a) - w / 2, py + dx * Math.sin(a) + dy * Math.cos(a) - h / 2, w, rest];
}

/** A place by hand grown `k` times and turned `by` degrees about a point of the sheet. */
export function growAbout([x, y, w, turn]: readonly [number, number, number, number], shape: number, root: { x: number, y: number }, k: number, by: number): [number, number, number, number] {
  const h = w / shape, a = by * Math.PI / 180;
  const dx = (x + w / 2 - root.x) * k, dy = (y + h / 2 - root.y) * k;
  return [root.x + dx * Math.cos(a) - dy * Math.sin(a) - w * k / 2, root.y + dx * Math.sin(a) + dy * Math.cos(a) - h * k / 2, w * k, turn + by];
}

/** A place by hand of a picture cut anew (ui/cut-editor.ts), so that what is left of it does not move. Both boxes are where it lay in its photo. */
export function refit([x, y, w, turn]: readonly [number, number, number, number], flip: boolean, was: Box, now: Box): [number, number, number, number] {
  const k = w / was.w, a = turn * Math.PI / 180;
  const dx = (now.x + now.w / 2 - was.x - was.w / 2) * k * (flip ? -1 : 1), dy = (now.y + now.h / 2 - was.y - was.h / 2) * k;
  return [x + (w - now.w * k) / 2 + dx * Math.cos(a) - dy * Math.sin(a), y + (was.h - now.h) * k / 2 + dx * Math.sin(a) + dy * Math.cos(a), now.w * k, turn];
}

/** What the editor's tray sorts the built-in pictures' parts into, by the picture's name. */
export const TRAY = ['Flowers', 'Leaves', 'Feathers', 'Stones'] as const;
export function trayOf(photo: string): typeof TRAY[number] {
  const name = PHOTOS[photo][0];
  return /feather/i.test(name) ? 'Feathers'
    : /garnet|citrine|malachite|lapis|amethyst|quartz|stones/i.test(name) ? 'Stones'
    : /fern|palm|monstera|haworthia|echeveria|leaves|ginkgo|pine|grasses|eucalyptus|berries/i.test(name) ? 'Leaves' : 'Flowers';
}

/** How a picture's things come in: a stem swings from where it grows, a stone is heavy, a feather or a loose leaf drifts.
 *  A board's own picture can be anything, so it only slides, unless it is one of the app's own (kindOfPart()). */
export type Kind = 'stem' | 'stone' | 'drift' | 'own';
export function kindOf(photo: string): Kind {
  if (!pieceByName(photo)) return 'own';
  const [name, , parts] = PHOTOS[photo];
  // Scattered over the paper: one turns about its own middle, not about an edge.
  const loose = parts.some(([, , , , x, y, , turns]) => turns && x > 0 && y > 0 && y < 1000);
  if (trayOf(photo) === 'Stones' || (loose && /cone/i.test(name))) return 'stone';
  return loose || /feather|maple|ginkgo|oak/i.test(name) ? 'drift' : 'stem';
}
export const kindOfPart = ({ from = '' }: WallpaperPart): Kind => kindOf(from.replace(/-\d+$/, ''));

/** Where a part starts from: how far it is moved, as translate() takes it, how many degrees it is turned, and how much
 *  longer than the rest it takes. `r` is 0 to 1, and `i` its number. Not known where it lies (a phone's corner), it comes from the side. */
export function entrance(kind: Kind, at: PhotoPart | null, i: number, r: number): { from: string, turn: number, slow: number } {
  if (kind === 'stone') return { from: '-70%, 0', turn: -(8 + r * 6), slow: 1.2 };
  if (kind === 'drift') return { from: '-70%, -12%', turn: (i % 2 ? 1 : -1) * (25 + r * 20), slow: 1.3 };
  if (kind === 'own') return { from: '-70%, 0', turn: -(5 + r * 6), slow: 1 };
  const [, top, , h, x, y, , turns] = at ?? [0, 0, 0, 0, 0, 0, 0, 1];
  // One that stands on the foot or hangs from the top comes from there, give or take a place by hand's rounding. A photo cut off at the edge would show its cut side turned far,
  // and one cut off at the foot too starts a little under it, or the turn would lift the cut into sight.
  const from = x > 1 && y >= 999 ? '0, 30%' : x > 1 && y <= 1 ?'0, -30%' : !turns && top + h >= 999 ? '-45%, 5%' : '-45%, 0';
  return { from, turn: -(20 + r * 8) * (turns ? 1 : 0.6), slow: 1.15 };
}

/** The share of the zoom's slide a part makes: its own reach against the farthest's, so all of them keep the same share of
 *  themselves in sight. The parts of one photo cut up go together, or it would come apart. */
export const slideShare = (loose: boolean, right: number, far: number) => (loose && far > 0 ? Math.min(1, Math.max(0, right / far)) : 1);

/** `custom-2` as its number, or 0 for any other name. */
export const customNumber = (name: string | null) => Number(/^custom-(\d{1,3})$/.exec(name ?? '')?.[1] ?? 0);

/** The switch in the wallpaper record a whimsy tier reads, or null off the dial's three stops. */
export function tierSwitch(whimsy: unknown): 'show' | 'middle' | 'harsh' | null {
  // Number('') and Number(null) are 0, which would read as Softish.
  const n = typeof whimsy === 'number' || (typeof whimsy === 'string' && whimsy.trim()) ? Number(whimsy) : NaN;
  return n === 0 ? 'show' : n === 1 ? 'middle' : n === 2 ? 'harsh' : null;
}

/**
 * How much of the window's width each side may take at a board zoom (1 is
 * 100%): the two together take 120% less the zoom, so none from 120% up, a
 * tenth each at 100%, and never more than 30% a side.
 */
export function edgeShare(zoom: number): number {
  return Math.min(0.3, Math.max(0, (1.2 - zoom) / 2));
}

/**
 * How much of its reach a phone's corner art keeps at a board zoom: all of it up
 * to 20%, a sliver at 60%, and none from 100%.
 */
export function phoneShare(zoom: number): number {
  return Math.min(1, (Math.max(0, 1 - zoom) / 0.8) ** 2);
}

/**
 * Where a part nudged `by` px along one axis is put, from where it is drawn: it
 * runs from `from` to `to`, and the window from 0 to `end`. One that comes in
 * over an edge must not show its cut side, so it lies `tuck` px past the edge
 * less what it has there already, and moves only as far as it then has.
 */
export function nudge(by: number, from: number, to: number, end: number, tuck: number): number {
  const near = from <= 1, far = to >= end - 1;
  const spareNear = near ? Math.max(0, -from) : Infinity, spareFar = far ? Math.max(0, to - end) : Infinity;
  const rest = near === far ? 0 : near ? -Math.max(0, tuck - spareNear) : Math.max(0, tuck - spareFar);
  return Math.min(spareNear, Math.max(-spareFar, rest + by));
}

/** How far a phone's two ends reach in from the side, as a share of the width: on the canvas and on the Feed's title. */
const PHONE_REACH = { canvas: { foot: 0.42, top: 0.32 }, feed: { foot: 0.34, top: 0.25 } };
/** And up or down it, as a share of the height, so the foot's never meets the top's. */
const PHONE_SHARE = { foot: 0.6, top: 0.38 };
/** The most of a phone's long side a corner's art may take: this much of its short side. */
export const PHONE_ALONG = 0.6;

/**
 * Where one end's parts go in a phone's box of `w` by `h`: `k`, the px for one of
 * the sheet's units, and `at`, the px its y=0 lies at. `along` is the px of the
 * long side it may take, `clear` the px the buttons take at the top.
 */
export function phoneFit(end: PhoneEnd, which: 'foot' | 'top', on: 'canvas' | 'feed',
  { w, h, along, clear }: { w: number, h: number, along: number, clear: number }): { k: number, at: number } {
  const [flag, far, y0, y1] = end;
  // On its side a phone is wider than the art should be: as wide as it is high, or a title's 3:2.
  const across = Math.min(w, h * (on === 'feed' ? 1.5 : 1));
  const from = which === 'foot' || flag ? 0 : clear;
  const limit = Math.max(0, Math.min(along, h * PHONE_SHARE[which]) - from);
  // Up to a third may be past the edge it grows from, so a tall one is not shrunk to a sprig.
  const whole = which === 'foot' ? !!flag : !!from;
  const k = Math.min(across * PHONE_REACH[on][which] / far, limit / ((y1 - y0) * (whole ? 1 : 0.67)));
  const at = which === 'top' ? Math.min(from - y0 * k, from + limit - y1 * k)
    : Math.max(h - Math.min(1000 - y1, 40) * k - y1 * k, h - limit - y0 * k);
  return { k, at };
}

/** A picture's moving part, or with no `part` the small one the chooser shows,
 *  document-relative like every asset path. The hash makes changed bytes a new
 *  address, since sw.js keeps these from one version to the next. */
export const photoURL = (name: string, part?: number) =>
  `./assets/img/wallpaper/${name}${part === undefined ? '' : `-${part}`}.avif?${PHOTOS[name]?.[1] ?? ''}`;

/** Every picture for the chooser: `first` ahead of the rest, then on round the
 *  colour wheel; the last four families are not on it. */
export function piecesFrom(first: Family): string[] {
  const from = (list: readonly Family[]) => {
    const at = Math.max(0, list.indexOf(first));
    return [...list.slice(at), ...list.slice(0, at)];
  };
  const wheel = from(FAMILIES.slice(0, 7)), plain = from(FAMILIES.slice(7));
  return (plain.includes(first) ? [...plain, ...wheel] : [...wheel, ...plain])
    .flatMap(f => PIECES[f].map(n => `${f}-${n}`));
}

/** The family a palette's accent belongs to. */
export function familyOf(accent: OKLCh): Family {
  const name = colourName(accent);
  return isFamily(name) ? name : 'grey';
}

const isFamily = (name: string): name is Family => FAMILIES.some(f => f === name);

/** The tone names, highlight first, deepest last. The SVGs' classes are these. */
export const TONES = ['hi', '1', '2', '3', '4', '5'] as const;

/**
 * Steps from the paper, in OKLab lightness, and how much chroma each carries
 * against the paper's own. The light set sinks into the sheet as the
 * photographs do; the dark one is low-key: bodies a breath above the paper,
 * shade below it, a highlight that reads as rim light.
 */
const LIGHT_STEPS = [0.035, -0.05, -0.12, -0.21, -0.31, -0.42];
const DARK_STEPS = [0.24, 0.14, 0.085, 0.04, -0.03, -0.07];
const CHROMA = [0.6, 1.2, 1.5, 1.7, 1.6, 1.3];

/** How far the tones' hue leans from the paper's toward the accent's. */
const HUE_LEAN = 0.25;
/** Below this the paper reads as no colour, and the accent's hue is used whole. */
const GREY_PAPER = 0.015;
/** Below this the accent is a grey too, and the pieces stay as grey as the paper. */
const GREY_ACCENT = 0.04;

/** The shorter way round from a to b, t of the way. */
function leanHue(a: number, b: number, t: number) {
  const d = ((b - a + 540) % 360) - 180;
  return (a + d * t + 360) % 360;
}

/**
 * The six tones, as `#rrggbb` by name, plus `eye`: the accent itself, for the
 * small focal detail a piece is allowed. Family from the accent, tone from the
 * paper - the maintainer's answer, and what the reference photographs do.
 */
export function wallpaperTones(paper: OKLCh, accent: OKLCh, dark: boolean): Record<string, string> {
  const greyAccent = accent.C < GREY_ACCENT;
  const h = paper.C < GREY_PAPER && !greyAccent ? accent.h
    : greyAccent ? paper.h : leanHue(paper.h, accent.h, HUE_LEAN);
  // A grey family stays grey; otherwise at least enough colour to tell the
  // family, however pale the sheet.
  const base = greyAccent ? Math.min(paper.C, 0.02) : Math.max(paper.C, Math.min(accent.C * 0.35, 0.05), 0.02);
  const steps = dark ? DARK_STEPS : LIGHT_STEPS;
  const out: Record<string, string> = {};
  TONES.forEach((tone, i) => {
    const L = Math.min(0.995, Math.max(0.06, paper.L + steps[i]));
    out[tone] = hex(L, Math.min(0.16, base * CHROMA[i]), h);
  });
  out.eye = hex(accent.L, accent.C, accent.h);
  return out;
}

/** A small stable hash of a string, for the pick below. FNV-1a. */
function hash32(s: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** The arrangement a board lands on within a family: the same every time it opens. */
export function pieceFor(seed: string, family: Family): number {
  const all = PIECES[family], hash = hash32(seed + '/' + family), n = hash % all[all.length - 1] + 1;
  // Counted with the gaps in, so taking a picture out changes only the boards that had it.
  return all.includes(n) ? n : all[hash % all.length];
}

// The app icon's art as SVG: three cards on the dotted board and one plant over
// them, or for the m, the letter alone on near-black. The plants are <id>.webp
// beside this file, one for the default and each APP_ICONS entry (ui/app-icon.ts), cut from the
// wallpaper's own pictures. Each is a clear layer 512 units wide and 840 tall over
// the 512 tile, so a stem carries on past the tile's foot, where the smaller
// maskable drawing still shows it.
// letter-m.webp is out of Collage letters: "m", Flowers, no paper, white scraps, piece
// size 40, weight 700, seed 12, as it packed at v0.905: a seed gives other letters now. letter-m-small.webp is the white paper of the same
// letter with nothing on it, for 32 px and less, where the flowers turn to noise.
// letter-m-tab.webp is the browser tab's alone: weight 500, seed 5, and white scraps
// 5 cells wider than the flower, not the pop-up's 2.7.
// Read by tools/gen-app-icons.mjs and mobile/tools/make-icons.mjs.

import { fileURLToPath } from 'node:url';

export { APP_ICONS, DEFAULT_APP_ICON } from '../../web/assets/js/ui/app-icon.ts';

const PAPER = '#fbf8f1';
const DARK = '#2b2624';

/** Each icon's three cards, the m having none: top left, right, bottom left. The peony's are Papyrus,
 *  Orca and Absinthe, each its palette's --accent (tokens.css), and stay. The
 *  others are picked to suit the plant and to stand off it. */
const COLOURS = {
  peony: ['#b94900', '#008379', '#687b00'],
  protea: ['#8a2f4a', '#2f6b5e', '#6f8248'],
  'white-peony': ['#c2556b', '#2f6f4f', '#8a953a'],
  'open-magnolia': ['#6b3f5c', '#2c5a73', '#a67c3a'],
  'red-berries': ['#1f5c4a', '#e0b45a', '#8fb3a5'],
  hydrangea: ['#e8a33d', '#d9626b', '#5f8a3c'],
  lavender: ['#e3b23c', '#b9a5d9', '#8fae7c'],
  fiddlehead: ['#6a3b2a', '#d98a2b', '#1f5a4c'],
  scallop: ['#1f6f8b', '#e08a6d', '#123f5c'],
  turban: ['#e6a15c', '#1d7a7f', '#c4564a'],
  acorn: ['#3f6b3a', '#e2b04a', '#274b45'],
  feather: ['#1f4e79', '#2a9d8f', '#e9c46a'],
};

/** Back to front. */
export function cards(id) {
  if (!COLOURS[id]) return '';
  const [left, right, foot] = COLOURS[id];
  return `
  <rect x="69" y="82" width="226" height="170" rx="22" fill="${left}" transform="rotate(-4 182 167)"/>
  <rect x="267" y="104" width="176" height="236" rx="22" fill="${right}" transform="rotate(4 355 222)"/>
  <rect x="95" y="238" width="206" height="172" rx="22" fill="${foot}" transform="rotate(3 198 324)"/>`;
}

const DOTS = `<defs><pattern id="dots" width="48" height="48" patternUnits="userSpaceOnUse">
    <circle cx="24" cy="24" r="2.8" fill="#372a1d" fill-opacity="0.16"/>
  </pattern></defs>`;

/** As a PNG, which is what sharp's SVG reader draws; a WebP in there comes out
 *  as nothing, with no error. `sharp` is the caller's, from its own package. */
export async function plant(sharp, id) {
  const png = await sharp(fileURLToPath(new URL(`${id}.webp`, import.meta.url))).png().toBuffer();
  return `<image width="512" height="840" href="data:image/png;base64,${png.toString('base64')}"/>`;
}

/** The board behind, over a square of units. */
export function ground(id, x = 0, size = 512, rx = 0) {
  const sheet = fill => `<rect x="${x}" y="${x}" width="${size}" height="${size}" rx="${rx}" fill="${fill}"/>`;
  return COLOURS[id] ? DOTS + sheet(PAPER) + sheet('url(#dots)') : sheet(DARK);
}

/** Inside the circle a mask may cut to, whose radius is `reach` units: 204 for a web
 *  maskable. The m's corners go furthest, 257 from the middle; the cards' go 245. */
export const safe = (body, reach = 204) =>
  `<g transform="translate(256 256) scale(${reach / 257}) translate(-256 -256)">${body}</g>`;

export const svg = (body, box = '0 0 512 512') => Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" width="1024" height="1024">${body}</svg>`);

/** The icon with its own rounded corners, of what plant() gave. */
export const tile = (id, drawn) => svg(`${ground(id, 0, 512, 112)}
  <clipPath id="tile"><rect width="512" height="512" rx="112"/></clipPath>
  <g clip-path="url(#tile)">${cards(id)}${drawn}</g>`);

/** The same for a system that cuts the corners itself. */
export const maskable = (id, drawn) => svg(ground(id) + safe(cards(id) + drawn));

// The app icon's art as SVG: three cards on the dotted board and one plant over
// them. The plants are <id>.webp beside this file, one for each APP_ICONS entry
// (ui/app-icon.ts), cut from the wallpaper's own pictures. Each is a clear layer
// 512 units wide and 840 tall over the 512 tile, so a stem carries on past the
// tile's foot, where the smaller maskable drawing still shows it.
// Read by tools/gen-app-icons.mjs and mobile/tools/make-icons.mjs.

import { fileURLToPath } from 'node:url';

export { APP_ICONS, DEFAULT_APP_ICON } from '../../web/assets/js/ui/app-icon.ts';

const PAPER = '#fbf8f1';

/** Papyrus, Orca and Absinthe, each its palette's --accent (tokens.css). Back to front. */
export const CARDS = `
  <rect x="69" y="82" width="226" height="170" rx="22" fill="#b94900" transform="rotate(-4 182 167)"/>
  <rect x="267" y="104" width="176" height="236" rx="22" fill="#008379" transform="rotate(4 355 222)"/>
  <rect x="95" y="238" width="206" height="172" rx="22" fill="#687b00" transform="rotate(3 198 324)"/>`;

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
export const ground = (x = 0, size = 512, rx = 0) => `${DOTS}
  <rect x="${x}" y="${x}" width="${size}" height="${size}" rx="${rx}" fill="${PAPER}"/>
  <rect x="${x}" y="${x}" width="${size}" height="${size}" rx="${rx}" fill="url(#dots)"/>`;

/** Inside the circle a mask may cut to. The cards' half diagonal is 253 units,
 *  so 0.74 puts it at 187, and the safe circle's radius is 204. */
export const safe = body => `<g transform="translate(256 256) scale(0.74) translate(-256 -256)">${body}</g>`;

export const svg = (body, box = '0 0 512 512') => Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" width="1024" height="1024">${body}</svg>`);

/** The icon with its own rounded corners, of what plant() gave. */
export const tile = drawn => svg(`${ground(0, 512, 112)}
  <clipPath id="tile"><rect width="512" height="512" rx="112"/></clipPath>
  <g clip-path="url(#tile)">${CARDS}${drawn}</g>`);

/** The same for a system that cuts the corners itself. */
export const maskable = drawn => svg(ground() + safe(CARDS + drawn));

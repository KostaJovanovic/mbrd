// Make the Android launcher icons and splash screens from tools/app-icons/. The
// default goes into mobile/assets/logo.png (an input, committed), then
// @capacitor/assets writes the mipmaps and splashes into android/app/src/main/res/,
// and the adaptive layers of the default and of every icon Settings offers are drawn
// after it. Run from mobile/: npm run icons. Rerun when the art changes.

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { APP_ICONS, cards, DEFAULT_APP_ICON, ground, plant, safe, svg, tile } from '../../tools/app-icons/art.mjs';

const MOBILE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(MOBILE, 'assets');
// manifest.json's background_color, the paper the site is printed on. The dark
// variants use it too: the app has no dark launcher or splash of its own.
const PAPER = '#faf8f3';
const SIZE = 1024;

/** Any of art.mjs's drawings, at a size. They are 1024 themselves. */
const draw = (art, size = SIZE) => sharp(art, { unlimited: true }).resize(size, size);

mkdirSync(OUT, { recursive: true });
// With its own corners, which the splash shows on the paper.
await draw(tile(DEFAULT_APP_ICON, await plant(sharp, DEFAULT_APP_ICON)))
  .png()
  .toFile(join(OUT, 'logo.png'));
console.log('make-icons: mobile/assets/logo.png');

const cli = join(MOBILE, 'node_modules', '@capacitor', 'assets', 'bin', 'capacitor-assets');
execFileSync(process.execPath, [
  cli, 'generate', '--android',
  '--iconBackgroundColor', PAPER,
  '--iconBackgroundColorDark', PAPER,
  '--splashBackgroundColor', PAPER,
  '--splashBackgroundColorDark', PAPER,
], { cwd: MOBILE, stdio: 'inherit' });

// Then the adaptive icon again, over what capacitor-assets wrote: it can only paint
// the flattened logo as the foreground, so the background layer was hidden and
// there was no monochrome layer for Android 13's themed icons. Here the art is
// split: paper and dots behind, the cards and the plant in front, and both in one
// colour as the monochrome. Each layer fills the full 108dp canvas, so the
// launcher has a margin to move them in, and the 768-unit box lets the dots and a
// stem run on into it.
const BOX = '-128 -128 768 768';
// 66dp of the 72dp a launcher shows is safe under any mask: a radius of 235 units.
const REACH = 235;
const RES = join(MOBILE, 'android', 'app', 'src', 'main', 'res');
const DENSITIES = { ldpi: 0.75, mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };

/** Android uses only the alpha of this layer and tints it to the wallpaper: faint
 *  cards, and the plant as solid as each part of it is light, so petals still show. */
async function monochrome(id, drawn) {
  const { data, info } = await draw(svg(safe(drawn, REACH), BOX)).raw().toBuffer({ resolveWithObject: true });
  const light = i => (0.3 * data[i] + 0.59 * data[i + 1] + 0.11 * data[i + 2]) / 255;
  // Against its own lightest part, or a dark flower would all but vanish.
  let top = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 250) top = Math.max(top, light(i));
  for (let i = 0; i < data.length; i += 4) data[i + 3] *= 0.4 + 0.6 * light(i) / top;
  const flower = await sharp(data, { raw: info }).png().toBuffer();
  // The plant's own shape out of the cards first, or they would show through it.
  const shape = await draw(svg(safe(drawn, REACH), BOX)).png().toBuffer();
  const behind = await draw(svg(`<g opacity="0.35">${safe(cards(id), REACH)}</g>`, BOX))
    .composite([{ input: shape, blend: 'dest-out' }]).png().toBuffer();
  return sharp(behind).composite([{ input: flower }]).png().toBuffer();
}

const adaptive = (front) => `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@mipmap/${front === 'ic_launcher' ? front : 'icon'}_background" />
    <foreground android:drawable="@mipmap/${front}_foreground" />
    <monochrome android:drawable="@mipmap/${front}_monochrome" />
</adaptive-icon>
`;
const anydpi = (name, front) => writeFileSync(join(RES, 'mipmap-anydpi-v26', `${name}.xml`), adaptive(front));

await Promise.all([DEFAULT_APP_ICON, ...APP_ICONS.map(i => i.id)].map(async id => {
  const drawn = await plant(sharp, id);
  const front = await draw(svg(safe(cards(id) + drawn, REACH), BOX)).png().toBuffer();
  const mono = await monochrome(id, drawn);
  if (id === DEFAULT_APP_ICON) {
    const behind = await draw(svg(ground(id, -128, 768), BOX)).png().toBuffer();
    await Promise.all(Object.entries(DENSITIES).flatMap(([density, scale]) =>
      Object.entries({ background: behind, foreground: front, monochrome: mono }).map(([name, art]) =>
        sharp(art).resize(108 * scale).png().toFile(join(RES, `mipmap-${density}`, `ic_launcher_${name}.png`)))));
    // Android 7's round one, which capacitor-assets cuts out of the square and through the m's feet.
    const round = await draw(svg(`<clipPath id="round"><circle cx="256" cy="256" r="256"/></clipPath>
      <g clip-path="url(#round)">${ground(id)}${safe(cards(id) + drawn, REACH)}</g>`)).png().toBuffer();
    await Promise.all(Object.entries(DENSITIES).map(([density, scale]) =>
      sharp(round).resize(48 * scale).png().toFile(join(RES, `mipmap-${density}`, 'ic_launcher_round.png'))));
    anydpi('ic_launcher', 'ic_launcher');
    anydpi('ic_launcher_round', 'ic_launcher');
    return;
  }
  // The others in the two sharpest sizes only, which Android scales down for the
  // rest, and as WebP: a full set of each would be most of the APK's growth.
  const name = `icon_${id.replaceAll('-', '_')}`;
  await Promise.all(['xxhdpi', 'xxxhdpi'].flatMap(density => {
    const to = part => join(RES, `mipmap-${density}`, `${name}${part}.webp`);
    const scale = DENSITIES[density];
    return [
      sharp(front).resize(108 * scale).webp({ quality: 90 }).toFile(to('_foreground')),
      sharp(mono).resize(108 * scale).webp({ quality: 80 }).toFile(to('_monochrome')),
      // Android 7 has no adaptive icons and reads this one.
      draw(tile(id, drawn), 48 * scale).webp({ quality: 90 }).toFile(to('')),
    ];
  }));
  anydpi(name, name);
}));
// The dotted paper, one for all but the default.
await Promise.all(['xxhdpi', 'xxxhdpi'].map(density => draw(svg(ground('peony', -128, 768), BOX), 108 * DENSITIES[density])
  .webp({ quality: 90 }).toFile(join(RES, `mipmap-${density}`, 'icon_background.webp'))));
console.log(`make-icons: adaptive layers for ${APP_ICONS.length + 1} icons`);

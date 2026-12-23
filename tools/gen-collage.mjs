// Write what the Collage letters pop-up is made of: three sheets of cut-outs and
// one of paper in web/assets/img/collage/, and web/assets/js/ui/collage-pieces.ts,
// which says where each cut-out lies. Needs sharp from desktop/node_modules and
// research/wallpaper-photos/parts/, which is gitignored and only on the
// maintainer's disk. Output is committed so nobody else runs it.
//
//   node tools/gen-collage.mjs
//
// Licences: `-z-` in a part's name is Z-Image (Apache 2.0), `-q-` Qwen-Image 2.1,
// which is not for commercial use. A `-q-` part is here only when the wallpaper
// already ships that very picture (CHOSEN in research/wallpaper-photos/ship.py).

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PARTS = join(ROOT, 'research', 'wallpaper-photos', 'parts');
// Z-Image Turbo, 1024 px, seed 1: "Extreme macro texture photograph of blank white
// sugar paper, the whole frame is paper. Visible fine felt-like fibres and grain, a
// few very faint creases, evenly lit, flat. No edges, no text, nothing else."
const PAPER = join(ROOT, 'research', 'letter-m-2026-12-23', 'scrapbook', 'paper-sheet.webp');
const IMG = join(ROOT, 'web', 'assets', 'img', 'collage');
const TS = join(ROOT, 'web', 'assets', 'js', 'ui', 'collage-pieces.ts');

const sharp = createRequire(join(ROOT, 'desktop', 'package.json'))('sharp');

/** The long side of a cut-out, a sheet's width, and the clear pixels between two. */
const LONG = 256;
const WIDE = 2048;
const GAP = 4;

// A part by name, with @share to keep only the top share of it: the flower without
// its stem. Picked by eye, so no stem ends in a flat cut.
const BLOOMS = `black-1-2b-z-400@.31 black-1-2c-z-400@.32 black-3-b-z-300@.35 black-3-c-z-300@.5 black-1-a-z-200
  blue-1-1b-z-400 blue-1-1c-z-400 blue-1-a-z-200 blue-1-a-z-300 blue-3-1a-z-400@.27 blue-3-1b-z-400@.27
  blue-3-1c-z-400@.3 blue-3-c-z-300@.33 blue-3-b-z-300@.62 orange-1-b-z-200@.76 orange-1-a-z-200@.7
  pink-1-1b-z-400 pink-1-1c-z-400@.88 pink-1-a-z-300@.92 pink-1-b-z-200@.42 pink-1-b-z-300@.5 pink-1-2c-z-400@.37
  pink-3-1b-z-500@.62 pink-3-1a-z-500@.68 pink-3-3a-z-500@.9 pink-3-3b-z-500 pink-3-3c-z-500 pink-4-1a-z-500@.93
  pink-4-1b-z-500@.65 pink-4-1c-z-500@.93 pink-4-2c-z-500@.56 pink-4-3b-z-500@.47 purple-1-2a-z-400@.26
  purple-1-2c-z-400@.28 red-1-a-z-200 red-1-b-z-200@.44 red-3-2a-z-500@.44 red-3-2b-z-500@.44 red-3-3b-z-500@.5
  red-3-4a-z-500@.48 red-3-c-z-300@.59 white-1-1b-z-400@.5 white-1-2b-z-400 white-1-2c-z-400 white-1-a-q-200@.76
  white-1-a-z-200@.78 white-1-c-q-200 white-1-c-z-200@.83 white-3-1b-z-400@.6`;
const GREENS = `black-3-a-z-300 black-3-1b-z-400 blue-1-2a-z-400 blue-1-2b-z-400 blue-1-2c-z-400 pink-3-2c-z-500@.6
  pink-4-3a-z-500 pink-4-puff-0 purple-1-1a-z-400 purple-1-1b-z-400 purple-1-1c-z-400 purple-1-a-z-200
  purple-1-b-z-200@.8 purple-1-b-z-301@.8 purple-1-c-z-200@.64 red-3-1a-q-600 red-3-1c-q-600@.72 red-3-1b-z-400
  white-1-1a-z-400 white-3-b-z-300 white-3-c-z-300 yellow-3-1a-z-400 yellow-3-1b-z-400 yellow-3-a-z-300
  yellow-3-b-z-300 yellow-3-c-z-300 yellow-3-c-z-301 green-6-1a-z-400 green-6-1b-z-400 green-6-a-z-300
  black-1-c-z-300 blue-1-c-z-200 green-1-a-z-200@.8 green-1-b-z-200@.8 green-1-c-z-300@.8 green-2-1a-z-400@.66
  green-2-1b-z-400@.62 green-2-2b-z-400@.88 green-2-b-z-200@.86 green-2-a-z-200@.86 green-3-2a-z-400
  green-3-2b-z-400 green-3-2c-z-400 green-3-a-z-200 green-3-b-z-300 green-3-c-z-200 green-4-1b-z-400
  green-4-2b-z-400 green-4-1c-z-400 green-4-a-z-200 green-4-c-z-300 green-4-b-z-200 green-6-1c-z-400
  green-7-1a-z-400 green-7-1b-z-400 green-7-3a-z-500 green-7-c-z-300 grey-1-1a-z-400 grey-1-1b-z-400
  grey-1-2a-z-400 grey-1-2b-z-400 grey-1-2c-z-400 grey-1-a-z-200 grey-1-c-z-200 orange-1-c-z-200 pink-1-c-z-200
  red-1-c-z-200`;
const SHEETS = {
  flowers: [BLOOMS, GREENS],
  autumn: ['', `brown-1-1b-z-400 brown-1-a-z-300 brown-1-a-z-200 brown-1-b-z-200 brown-1-b-z-300 brown-1-2a-z-400
    brown-1-2b-z-400 brown-1-c-z-200 brown-2-1c-z-400 brown-2-2a-z-400 brown-2-2b-z-400 brown-2-a-q-200
    brown-2-a-z-200 brown-2-a-z-300 brown-2-b-z-200 brown-2-b-z-300 brown-2-b-z-301 brown-2-c-q-200 brown-2-c-z-200
    brown-2-c-z-300 brown-3-1a-z-400@.7 brown-3-1b-z-400@.65 brown-3-1c-z-400@.65 brown-3-a-z-300 brown-3-b-z-300
    brown-3-c-z-301 green-2-c-z-301@.88 orange-2-2a-z-400 orange-2-2b-z-400 orange-2-a-z-200@.76
    orange-2-b-z-200@.77 orange-2-b-z-300@.77 orange-2-c-z-200@.74 orange-2-c-z-300@.75 orange-2-c-z-301@.74
    orange-3-1a-q-600 orange-3-1b-q-600 orange-3-1c-q-600 orange-3-2a-q-600 orange-3-2b-q-600 orange-3-2c-q-600
    yellow-1-a-z-200 yellow-1-a-z-300@.63 yellow-1-b-z-200@.64 yellow-1-c-z-200@.63 yellow-1-c-z-300@.62
    yellow-1-b-z-301@.75`],
  stones: ['', `grey-2-a-z-200 grey-2-a-z-301 grey-2-b-z-200 grey-2-b-z-301 grey-2-b-z-300 grey-2-c-z-200 grey-2-c-z-301
    blue-2-a-z-200 blue-2-a-z-301 blue-2-b-z-200 blue-2-b-z-301 blue-2-c-z-200 blue-2-c-z-301 green-5-a-z-200
    green-5-a-z-300 green-5-b-z-200 green-5-b-z-300 green-5-c-z-200 green-5-c-z-300 green-5-c-z-301 pink-2-c-q-200
    pink-2-c-z-200 grey-2-2a-z-400 grey-2-2b-z-400 grey-2-2c-z-400 black-2-b-z-300 black-2-a-z-300 black-2-c-z-300
    blue-2-2a-z-400 blue-2-2c-z-400 green-5-2a-z-400 green-5-2b-z-400 pink-2-2a-z-400
    pink-2-2c-z-400 pink-2-b-q-200 pink-2-a-q-200 pink-2-a-z-200 purple-2-2a-z-400 purple-2-2c-z-400
    purple-2-a-z-300 purple-2-b-z-200 purple-2-c-z-301 red-2-a-z-200 red-2-c-z-200 red-4-1a-z-500 red-4-3b-z-500
    red-4-3c-z-500 red-4-2b-z-500 white-2-2c-z-400 white-2-a-z-200 white-2-b-z-200 white-2-c-z-200 yellow-2-2a-z-400
    yellow-2-b-z-200 yellow-2-c-z-200 yellow-2-c-z-300 yellow-2-a-z-200 yellow-2-a-z-300`],
};

/** One cut-out, tight and at its size, without the soft shadow baked into the part. */
async function cutout(spec, bloom) {
  const [name, share = '1'] = spec.split('@');
  const file = sharp(join(PARTS, `${name}.webp`)).ensureAlpha();
  const { width, height } = await file.metadata();
  const { data, info } = await file
    .extract({ left: 0, top: 0, width, height: Math.round(height * +share) })
    .raw().toBuffer({ resolveWithObject: true });
  let [x0, y0, x1, y1] = [width, height, 0, 0];
  for (let i = 3; i < data.length; i += 4) {
    data[i] = Math.max(0, Math.min(255, (data[i] - 60) / 195 * 255));
    if (data[i] <= 120) continue;
    const at = i >> 2, x = at % info.width, y = Math.floor(at / info.width);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  const cut = await sharp(data, { raw: info })
    .extract({ left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 }).png().toBuffer();
  const small = await sharp(cut).resize(LONG, LONG, { fit: 'inside' }).raw().toBuffer({ resolveWithObject: true });
  // Pictures of one subject share a kind, and are kept apart in a letter.
  const kind = name.split('-').slice(0, 3).join('-').replace(/(\d)[a-d]$/, '$1x');
  return { data: small.data, w: small.info.width, h: small.info.height, kind, bloom };
}

/** Shelves, tallest first. Sets each piece's x and y and answers the height used. */
function shelve(pieces) {
  let x = GAP, y = GAP, row = 0;
  for (const p of pieces.sort((a, b) => b.h - a.h)) {
    if (x + p.w + GAP > WIDE) { x = GAP; y += row + GAP; row = 0; }
    [p.x, p.y] = [x, y];
    x += p.w + GAP;
    row = Math.max(row, p.h);
  }
  return y + row + GAP;
}

/** Carry each edge's colour out into the clear pixels round it, or a lossy file rings dark there. */
function bleed(px, w, h) {
  const known = new Uint8Array(w * h);
  for (let i = 0; i < known.length; i++) known[i] = +(px[i * 4 + 3] > 0);
  for (let round = 0; round < 8; round++) {
    const found = [];
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (known[i]) continue;
      const near = [i - 1, i + 1, i - w, i + w].filter(j => known[j]);
      if (!near.length) continue;
      for (let k = 0; k < 3; k++) px[i * 4 + k] = near.reduce((sum, j) => sum + px[j * 4 + k], 0) / near.length;
      found.push(i);
    }
    for (const i of found) known[i] = 1;
  }
}

await mkdir(IMG, { recursive: true });
const table = [];
for (const [sheet, [blooms, rest]] of Object.entries(SHEETS)) {
  const specs = [blooms, rest].flatMap((list, i) => list.split(/\s+/).filter(Boolean).map(s => [s, i === 0]));
  const pieces = await Promise.all(specs.map(([spec, bloom]) => cutout(spec, bloom)));
  const high = shelve(pieces), px = Buffer.alloc(WIDE * high * 4);
  for (const p of pieces) {
    for (let y = 0; y < p.h; y++) p.data.copy(px, ((p.y + y) * WIDE + p.x) * 4, y * p.w * 4, (y + 1) * p.w * 4);
  }
  bleed(px, WIDE, high);
  const { size } = await sharp(px, { raw: { width: WIDE, height: high, channels: 4 } })
    .avif({ quality: 58, effort: 6 }).toFile(join(IMG, `${sheet}.avif`));
  console.log(`${sheet}: ${pieces.length} pieces, ${WIDE} x ${high}, ${Math.round(size / 1024)} KB`);
  table.push(`  ${sheet}: [\n${pieces.map(p => `    ['${p.kind}', ${p.x}, ${p.y}, ${p.w}, ${p.h}, ${+p.bloom}],`).join('\n')}\n  ],`);
}

// The paper: its uneven light divided out, so it tiles and tints evenly, and its
// grain lifted enough to be seen through a colour.
const { data: grain, info } = await sharp(PAPER).greyscale().raw().toBuffer({ resolveWithObject: true });
const light = await sharp(PAPER).greyscale().blur(24).raw().toBuffer();
const flat = grain.map((v, i) => Math.max(0, Math.min(255, 238 + (v - light[i]) * 2.2)));
const { size } = await sharp(flat, { raw: info }).avif({ quality: 60, effort: 6 }).toFile(join(IMG, 'paper.avif'));
console.log(`paper: ${info.width} x ${info.height}, ${Math.round(size / 1024)} KB`);

await writeFile(TS, `// Written by tools/gen-collage.mjs: where each cut-out lies in the sheets of
// web/assets/img/collage/, as [kind, x, y, width, height, 1 for a flower head].
// Two of one kind are the same subject. Not to be edited by hand.

export type PieceBox = readonly [string, number, number, number, number, number];

export const PIECE_SHEETS: Readonly<Record<'flowers' | 'autumn' | 'stones', readonly PieceBox[]>> = {
${table.join('\n')}
};
`);

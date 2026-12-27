// The demo boards, packed as .mbrd files the app opens. Photos and clips are the ones listed in
// source/photos.json and source/clips.json; the tune and the 3D vase are made here. y runs up on a board, x and y are a card's middle.
// scenes.mjs says what is on each and runs this. Cut down from research/trailer-2026-12-26/boards.mjs.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeZip } from '../../web/assets/js/storage/zip.ts';
import { arrange } from '../../web/assets/js/arrange/arrangements.ts';
import { HERE } from './film.mjs';

export const OUT = join(HERE, 'boards'), PHOTOS = join(HERE, 'source', 'photos'), CLIPS = join(HERE, 'source', 'clips');
export const MADE = join(HERE, 'source', 'made');
for (const d of [OUT, MADE]) mkdirSync(d, { recursive: true });

export const sets = JSON.parse(readFileSync(join(HERE, 'source', 'sets.json')));
const sizes = JSON.parse(readFileSync(join(HERE, 'source', 'photos.json')));
let seed = 11;
export const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
export const reseed = n => { seed = n; turn.clear(); };
/** The next name of a list, so that no two photos side by side have the same. */
const turn = new Map(), pick = list => { const i = turn.get(list) ?? 0; turn.set(list, i + 1); return list[i % list.length]; };
export const shuffled = list => { const a = [...list]; for (let i = a.length; i > 1;) { const j = Math.floor(rnd() * i--); [a[i], a[j]] = [a[j], a[i]]; } return a; };

const NAMES = {
  sea: ['Low tide', 'Cove at noon', 'Swell', 'Blue hour', 'The island', 'Salt', 'Lighthouse'], warm: ['October', 'Dry heat', 'Clay', 'Last light', 'Dunes', 'Yellow wall'],
  green: ['Moss', 'After rain', 'Understory', 'Fern', 'The path', 'Bamboo'], home: ['Kitchen table', 'Breakfast', 'The good cup', 'Window seat', 'Sunday'],
  arch: ['Facade', 'Stairwell', 'Roof line', 'Concrete', 'Glass'], night: ['Long exposure', 'North', 'After ten', 'Stars'], animals: ['Neighbour', 'Hello', 'Watching', 'Nap'],
  travel: ['Old town', 'Harbour', 'Up the hill', 'Side street'], objects: ['Desk', 'Found', 'Old type', 'Tools'], flowers: ['Bloom', 'Petals', 'May', 'From the garden'],
  more: ['Roll one', 'Roll two', 'Contact sheet'], dusk: ['Nine pm', 'Pink sky', 'Going home'], snow: ['First snow', 'Ridge', 'White out', 'Quiet'],
};

// --- cards ---------------------------------------------------------------------

let nextId = 0;
const base = (type, w, h, name, extra) => ({ id: `t${(nextId++).toString(36).padStart(4, '0')}`, type, x: 0, y: 0, w, h, rot: 0, z: 0, name, asset: null, meta: {}, ...extra });
const files = new Map();
/** A file by its bytes' hash, read once. */
function asset(path) {
  if (!files.has(path)) { const bytes = readFileSync(path); files.set(path, { hash: createHash('sha256').update(bytes).digest('hex'), bytes, ext: path.split('.').pop() }); }
  return files.get(path);
}
const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', webm: 'video/webm', wav: 'audio/wav', ply: 'model/ply' };
const fromFile = (type, path, w, h, name, meta = {}) => {
  const a = asset(path);
  return base(type, w, h, name, { file: path, asset: { hash: a.hash, embedded: true }, meta: { mime: MIME[a.ext], ext: a.ext, size: a.bytes.length, origName: name.endsWith(`.${a.ext}`) ? name : `${name}.${a.ext}`, sized: true, ...meta } });
};
/** A photo, `side` being the side of a square as large as it. */
export function photo(set, id, side = 222) {
  const file = `${set}-${id}.jpg`, { w, h } = sizes[file], k = side / Math.sqrt(w * h);
  return fromFile('image', join(PHOTOS, file), Math.round(w * k), Math.round(h * k), pick(NAMES[set]));
}
export const photos = (set, n = 99, side = 222) => sets[set].slice(0, n).map(id => photo(set, id, side));
export const note = (text, tint = 1, w = 208, h = 176) => base('note', w, h, text.split('\n')[0].replace(/^#+ /, ''), { meta: { text, tint } });
/** One of the film's three notes, as the app's own note editor makes it: a title at its largest, centred, from the top. Stuck to nothing. */
export const hero = (text, tint, w = 128, h = 84) => base('note', w, h, text, { meta: { text: `# ${text}`, tint, stuckTo: null, rich: { font: 'sheet', size: 1.8, valign: 'top', blocks: [{ tag: 'h1', align: 'center', text }] } } });
export const swatch = (hex, w = 128, h = 148) => base('swatch', w, h, hex.toUpperCase(), { meta: { hex } });
export const sticker = (shape, side = 84) => base('sticker', side, side, shape, { meta: { shape } });
export const clip = (name, w = 480) => fromFile('video', join(CLIPS, `${name}.webm`), w, Math.round(w * 9 / 16), name === 'jelly' ? 'Deep water' : 'Lavender', { duration: name === 'jelly' ? 8 : 4 });
export const tune = (name = 'Porch tune', w = 264) => fromFile('audio', join(MADE, 'tune.wav'), w, 157, name, { duration: 16 });
export const shape = (name, side = 224) => fromFile('model', join(MADE, `${name}.ply`), side, side, `${name}.ply`);
export const fence = (name, x, y, w, h, tint) => base('fence', w, h, name, { x, y, meta: tint ? { tint } : {} });
export const title = (name, x, y, w = 300, h = 150) => base('title', w, h, name, { id: '__title__', x, y });
export const at = (it, x, y, rot = 0, w = 0) => { if (w) { it.h = Math.round(it.h * w / it.w); it.w = w; } return Object.assign(it, { x, y, rot }); };

/** Lay cards out as the app's own Arrange does. `wide` gives them all one width first, for close columns. */
export function laid(items, name, center = { x: 0, y: 0 }, spacing = 24, { wide, ...more } = {}) {
  if (wide) for (const it of items) { if (it.type !== 'swatch') it.h = Math.round(it.h * wide / it.w); it.w = wide; }
  arrange(items, { name, center, spacing, ...more }).forEach((p, i) => { items[i].x = Math.round(p.x); items[i].y = Math.round(p.y); });
  return items;
}

export async function pack(file, { name, items, joins = [], whimsy = 1, palette = 'neutral', auto = false, dark = false, vars = {}, view = { x: 0, y: 0, zoom: 1 }, settings = {}, arrangement = 'masonry', top = [] }) {
  const used = new Map();
  items.forEach((it, i) => { it.z = i + 1 + (top.includes(it) ? 1000 : 0); if (it.file) used.set(it.asset.hash, asset(it.file)); });
  const clean = items.map(({ file: _, ...it }) => it);
  const board = {
    title: name, view: { pan: { x: view.x, y: view.y }, zoom: view.zoom },
    settings: { grid: true, axes: false, snap: whimsy === 2, hud: false, gridStyle: 'dots', gridStep: 64, spacing: 24, web: true, ...settings,
      appearance: { palette, vars, whimsy, ...(auto ? {} : { auto: false }), ...(dark ? { dark: true } : {}) } },
    arrangement, items: clean, layouts: { desktop: clean.map(({ id, x, y, w, h, rot, z }) => ({ id, x, y, w, h, rot, z })) },
    connections: joins, paletteSources: 24, mediaFit: 'cover', titleHidden: !items.some(i => i.type === 'title'),
  };
  const when = '2026-09-12T09:00:00.000Z';
  const zip = await writeZip([
    ['mimetype', Buffer.from('application/vnd.mbrd+zip')],
    ['manifest.json', Buffer.from(JSON.stringify({ format: 'mbrd', version: 1, app: 'mbrd trailer', created: when, modified: when, title: name, requires: [] }))],
    ['board.json', Buffer.from(JSON.stringify(board))],
    ...[...used.values()].map(a => [`assets/${a.hash}.${a.ext}`, a.bytes]),
  ].map(([name, data]) => ({ name, data, compress: false })));
  const to = join(OUT, `${file}.mbrd`);
  writeFileSync(to, Buffer.from(await zip.arrayBuffer()));
  return to;
}

// --- made here -------------------------------------------------------------------

/** Sixteen seconds of a plucked tune, so that the sound card has a real waveform. */
function makeTune() {
  const rate = 24000, n = rate * 16, pcm = new Float32Array(n), beat = 0.5;
  const line = [57, 64, 69, 72, 71, 69, 64, 60, 55, 62, 67, 71, 74, 71, 67, 62, 53, 60, 65, 69, 72, 69, 65, 60, 55, 59, 62, 67, 71, 74, 79, 74];
  line.forEach((m, i) => {
    const from = Math.round(i * beat * rate), hz = 440 * 2 ** ((m - 69) / 12), loud = i % 8 === 0 ? 0.5 : 0.22 + 0.2 * Math.abs(Math.sin(i * 2.1));
    for (let k = 0; k < rate * 1.6 && from + k < n; k++) {
      const t = k / rate;
      pcm[from + k] += loud * Math.exp(-t * 4.2) * (Math.sin(6.2832 * hz * t) + 0.4 * Math.sin(12.566 * hz * t) * Math.exp(-t * 5)) * Math.min(1, k / 60);
    }
  });
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, pcm[i] * 0.8)) * 32000), 44 + i * 2);
  writeFileSync(join(MADE, 'tune.wav'), b);
}

/** A surface point(u, v) → [x, y, z], coloured by colour(u, v), as a PLY. */
function ply(name, nu, nv, point, colour) {
  const verts = [], faces = [];
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) { const u = i / nu, v = j / nv; verts.push([...point(u, v).map(n => n.toFixed(4)), ...colour(u, v).map(Math.round)].join(' ')); }
  const id = (i, j) => i * (nv + 1) + j;
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) faces.push(`3 ${id(i, j)} ${id(i + 1, j)} ${id(i + 1, j + 1)}`, `3 ${id(i, j)} ${id(i + 1, j + 1)} ${id(i, j + 1)}`);
  writeFileSync(join(MADE, `${name}.ply`), ['ply', 'format ascii 1.0', `element vertex ${verts.length}`, 'property float x', 'property float y', 'property float z',
    'property uchar red', 'property uchar green', 'property uchar blue', `element face ${faces.length}`, 'property list uchar int vertex_indices', 'end_header', ...verts, ...faces, ''].join('\n'));
}
const mix = (a, b, k) => a.map((c, i) => c + (b[i] - c) * k);
const TAU = Math.PI * 2;
/** A turned pot from its outline: [height, radius] pairs, smoothed. */
function pot(name, line, a, b, ribs = 0) {
  const r = v => { const p = v * (line.length - 1), i = Math.min(line.length - 2, Math.floor(p)), k = (1 - Math.cos((p - i) * Math.PI)) / 2; return line[i] + (line[i + 1] - line[i]) * k; };
  ply(name, 96, 80, (u, v) => { const q = r(v) * (1 + ribs * Math.cos(u * TAU * 14)); return [q * Math.cos(-u * TAU), v * 2, q * Math.sin(-u * TAU)]; }, (u, v) => mix(a, b, Math.min(1, Math.max(0, (v - 0.45) * 5 + 0.35 * Math.sin(u * TAU * 3)))));
}
function makeShapes() {
  pot('Vase', [0.0, 0.42, 0.62, 0.78, 0.7, 0.42, 0.24, 0.25, 0.36], [201, 92, 62], [240, 226, 205]);
}

/** Make what is made here, then pack `scenes` (scenes.mjs). */
export async function make(scenes) {
  if (!existsSync(join(MADE, 'tune.wav'))) makeTune();
  if (!existsSync(join(MADE, 'Vase.ply'))) makeShapes();
  for (const [file, spec] of Object.entries(scenes)) await pack(file, await spec());
  // Whose pictures these are: only the ones on the film's boards.
  const clips = JSON.parse(readFileSync(join(HERE, 'source', 'clips.json'))), used = [...files.keys()].map(f => f.split(/[\\/]/).pop()).sort();
  writeFileSync(join(HERE, 'credits.json'), JSON.stringify({
    photos: Object.fromEntries(used.filter(f => sizes[f]).map(f => [f, (({ photographer, page, licence }) => ({ photographer, page, licence }))(sizes[f])])),
    clips: Object.fromEntries(clips.filter(c => used.includes(`${c.name}.webm`)).map(({ name, page, licence }) => [name, { page, licence }])),
    made: 'The tune on the sound card (tune.wav), the 3D vase (Vase.ply), the pointer (film.mjs), the letters of the name (letters.mjs, with the app\'s own Collage page) and all of the film\'s sound (sound.py) are made by the scripts in this folder.',
  }, null, 1) + '\n');
}

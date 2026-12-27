// The demo boards, packed as .mbrd files the app opens. Photos and clips are the ones listed in
// source/photos.json and source/clips.json; the 3D vase is made here. y runs up on a board, x and y are a card's middle.
// scenes.mjs says what is on each and runs this. From research/trailer-cinetic-2026-12-27/boards.mjs.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeZip } from '../../web/assets/js/storage/zip.ts';
import { HERE, sharp } from './film.mjs';

export const OUT = join(HERE, 'boards'), PHOTOS = join(HERE, 'source', 'photos'), CLIPS = join(HERE, 'source', 'clips');
export const MADE = join(HERE, 'source', 'made'), CROPS = join(MADE, 'crops');
for (const d of [OUT, MADE, CROPS]) mkdirSync(d, { recursive: true });

const sizes = JSON.parse(readFileSync(join(HERE, 'source', 'photos.json')));
/** The next name of a list, so that no two photos side by side have the same. */
const turn = new Map(), pick = list => { const i = turn.get(list) ?? 0; turn.set(list, i + 1); return list[i % list.length]; };

const NAMES = {
  sea: ['Low tide', 'Cove at noon', 'Swell', 'Blue hour', 'The island', 'Salt', 'Lighthouse'], warm: ['October', 'Dry heat', 'Clay', 'Last light', 'Dunes', 'Yellow wall'],
  green: ['Moss', 'After rain', 'Understory', 'Fern', 'The path', 'Bamboo'], home: ['Kitchen table', 'Breakfast', 'The good cup', 'Window seat', 'Sunday'],
  arch: ['Facade', 'Stairwell', 'Roof line', 'Concrete', 'Glass'], night: ['Long exposure', 'North', 'After ten', 'Stars'], animals: ['Neighbour', 'Hello', 'Watching', 'Nap'],
  travel: ['Old town', 'Harbour', 'Up the hill', 'Side street'], objects: ['Desk', 'Found', 'Old type', 'Tools'], flowers: ['Bloom', 'Petals', 'May', 'From the garden'],
  more: ['Roll one', 'Roll two', 'Contact sheet'], dusk: ['Nine pm', 'Pink sky', 'Going home'], snow: ['First snow', 'Ridge', 'White out', 'Quiet'],
};

/** The photos close enough to be read have the name that fits them. */
const CALLED = { 859: 'Side street', 1069: 'Deep water', 429: 'Breakfast', 901: 'North', 360: 'Petals', 308: 'Old town', 433: 'Neighbour', 846: 'Swell', 531: 'Found', 881: 'Blue hour', 1062: 'Nap', 867: 'Nine pm', 517: 'October', 1032: 'Dry heat', 434: 'Going home', 940: 'Moss' };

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
/**
 * A photo cut to a card of this size: a Softish print keeps its picture's shape (canvas/picture-shape.ts), so the
 * window inside its mat has to have the picture's (--mat and --chin in quality.css). `where` is sharp's crop position.
 */
export async function cropped(set, id, w, h, where = 'attention') {
  const m = Math.min(w, h) / 2, pw = w - 0.16 * m, ph = h - 0.34 * m, k = Math.max(1, Math.min(6, 1100 / Math.max(pw, ph)));
  const to = join(CROPS, `${set}-${id}-${w}x${h}.jpg`);
  if (!existsSync(to)) await sharp(join(PHOTOS, `${set}-${id}.jpg`)).resize(Math.round(pw * k), Math.round(ph * k), { fit: 'cover', position: where }).jpeg({ quality: 90 }).toFile(to);
  // And its hundred-pixel copy, as the app makes one of every photo dropped on it: far off it is drawn from that,
  // and while two fingers pull the board away, from sixteen pixels of it (canvas/placeholders.ts).
  const small = to.replace(/jpg$/, 'webp');
  if (!existsSync(small)) await sharp(to).resize(100, 100, { fit: 'inside' }).webp({ quality: 82 }).toFile(small);
  for (const f of [to, small]) crops.set(f, `${set}-${id}.jpg`);
  return Object.assign(fromFile('image', to, w, h, CALLED[id] ?? pick(NAMES[set])), { thumb: small });
}
const crops = new Map();
/** A note with the film's words on it, as the app's own note editor makes it: a title, centred, in the middle. Stuck to nothing. */
export const hero = (text, tint, w, h, size) => base('note', w, h, text, { meta: { text: `# ${text}`, tint, stuckTo: null, rich: { font: 'sheet', size, valign: 'middle', blocks: [{ tag: 'h1', align: 'center', text }] } } });
/** A cut-out picture from source/made: no print round it, as the app's own Collage letters land. */
export const cutout = (name, w) => { const f = join(MADE, `${name}.png`), b = readFileSync(f); return fromFile('image', f, w, Math.round(w * b.readUInt32BE(20) / b.readUInt32BE(16)), name, { bare: true }); };
/** A clip, with its first frame as its cover, as the app keeps one for every clip dropped on it. */
export const clip = (name, w = 480) => {
  const file = join(CLIPS, `${name}.webm`), cover = join(MADE, `${name}.jpg`);
  if (!existsSync(cover)) execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', file, '-frames:v', '1', '-q:v', '2', cover]);
  return Object.assign(fromFile('video', file, w, Math.round(w * 9 / 16), 'Lavender', { duration: 4 }), { cover });
};
export const shape = (name, side = 224) => fromFile('model', join(MADE, `${name}.ply`), side, side, `${name}.ply`);
export const at = (it, x, y, rot = 0, w = 0) => { if (w) { it.h = Math.round(it.h * w / it.w); it.w = w; } return Object.assign(it, { x, y, rot }); };

export async function pack(file, { name, items, joins = [], whimsy = 1, palette = 'neutral', auto = false, dark = false, vars = {}, view = { x: 0, y: 0, zoom: 1 }, settings = {}, arrangement = 'masonry', top = [] }) {
  const used = new Map();
  items.forEach((it, i) => { it.z = i + 1 + (top.includes(it) ? 1000 : 0); if (it.file) used.set(it.asset.hash, asset(it.file)); for (const k of ['cover', 'thumb']) if (it[k]) { const c = asset(it[k]); it.meta[k] = c.hash; used.set(c.hash, c); } });
  const clean = items.map(({ file: _, cover: __, thumb: ___, ...it }) => it);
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
  if (!existsSync(join(MADE, 'Vase.ply'))) makeShapes();
  for (const [file, spec] of Object.entries(scenes)) await pack(file, await spec());
  // Whose pictures these are: only the ones on the film's boards.
  const clips = JSON.parse(readFileSync(join(HERE, 'source', 'clips.json'))), used = [...new Set([...files.keys()].map(f => crops.get(f) ?? f.split(/[\\/]/).pop()))].sort();
  writeFileSync(join(HERE, 'credits.json'), JSON.stringify({
    photos: Object.fromEntries(used.filter(f => sizes[f]).map(f => [f, (({ photographer, page, licence }) => ({ photographer, page, licence }))(sizes[f])])),
    clips: Object.fromEntries(clips.filter(c => used.includes(`${c.name}.webm`)).map(({ name, page, licence }) => [name, { page, licence }])),
    made: 'The 3D vase (Vase.ply), the touch dots (film.mjs), the picture of the last three lines (lines.mjs, in the app\'s Vollkorn) and all of the film\'s sound (sound.py) are made by the scripts in this folder.',
  }, null, 1) + '\n');
}

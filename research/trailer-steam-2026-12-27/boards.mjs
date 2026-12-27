// The demo boards, packed as .mbrd files the app opens. Copied from research/trailer-2026-12-26/boards.mjs, with the
// sofas, the 3D sofa and boards inside boards added. Photos, clips and sofas are the ones listed in source/photos.json,
// clips.json and more.json; the tune and the 3D shapes are made here;
// the cut-outs are the app's own wallpaper pictures. y runs up on a board, x and y are a card's middle.
// scenes.mjs says what is on each and runs this.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeZip } from '../../web/assets/js/storage/zip.ts';
import { arrange } from '../../web/assets/js/arrange/arrangements.ts';
import { HERE, ROOT, sharp } from './film.mjs';

export const OUT = join(HERE, 'boards'), PHOTOS = join(HERE, 'source', 'photos'), CLIPS = join(HERE, 'source', 'clips');
export const MADE = join(HERE, 'source', 'made');
for (const d of [OUT, MADE]) mkdirSync(d, { recursive: true });

export const sets = JSON.parse(readFileSync(join(HERE, 'source', 'sets.json')));
const sizes = JSON.parse(readFileSync(join(HERE, 'source', 'photos.json')));
let seed = 11;
export const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
export const reseed = n => { seed = n; };
const pick = list => list[Math.floor(rnd() * list.length)];
export const shuffled = list => { const a = [...list]; for (let i = a.length; i > 1;) { const j = Math.floor(rnd() * i--); [a[i], a[j]] = [a[j], a[i]]; } return a; };

const NAMES = {
  sea: ['Low tide', 'Cove at noon', 'Swell', 'Blue hour', 'The island', 'Salt', 'Lighthouse'], warm: ['October', 'Dry heat', 'Clay', 'Last light', 'Dunes', 'Yellow wall'],
  green: ['Moss', 'After rain', 'Understory', 'Fern', 'The path', 'Bamboo'], home: ['Kitchen table', 'Breakfast', 'The good cup', 'Window seat', 'Sunday'],
  arch: ['Facade', 'Stairwell', 'Roof line', 'Concrete', 'Glass'], night: ['Long exposure', 'North', 'After ten', 'Stars'], animals: ['Neighbour', 'Hello', 'Watching', 'Nap'],
  travel: ['Day two', 'Old town', 'Harbour', 'Up the hill', 'Side street'], objects: ['Desk', 'Found', 'Old type', 'Tools'], flowers: ['Bloom', 'Petals', 'May', 'From the garden'],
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
/** A note as the app's own note editor makes it: titles, centred, at its largest letters. Stuck to nothing. */
export const hero = (lines, tint, w, h, size = 1.8) => base('note', w, h, lines.join(' '), { meta: { text: lines.map(t => `# ${t}`).join('\n'), tint, stuckTo: null, rich: { font: 'sheet', size, valign: 'middle', blocks: lines.map(text => ({ tag: 'h1', align: 'center', text })) } } });
/** A picture cut to `w` by `h` about its middle, with the app's own crop. */
export function cropped(it, w, h) {
  const have = it.w / it.h, want = w / h, c = have > want ? { w: want / have, h: 1 } : { w: 1, h: have / want };
  if (it.type === 'image') it.meta.crop = { x: (1 - c.w) / 2, y: (1 - c.h) / 2, ...c };
  return Object.assign(it, { w, h });
}
/** One of the museum sofas or the large landscapes (source/get-more.mjs), `w` wide, cut to `h` where that is given. */
const more = dir => async (name, w, h, called = name) => {
  const path = join(HERE, 'source', dir, `${name}.jpg`), m = await sharp(path).metadata();
  const it = fromFile('image', path, w, Math.round(w * m.height / m.width), called);
  return h ? cropped(it, w, h) : it;
};
export const sofa = more('sofas'), wide = more('wide');
/** The extra photos for the giant sofa (source/get-blues.mjs), all square. */
export const blues = JSON.parse(readFileSync(join(HERE, 'source', 'blues.json')));
export const blue = (id, side) => fromFile('image', join(HERE, 'source', 'blues', `${id}.jpg`), side, side, 'Blue');
/** A card that opens another board, one of `boards` given to pack(). */
export const door = (child, name, w = 240, h = 180) => base('board', w, h, name, { meta: { board: child } });
export const swatch = (hex, w = 128, h = 148) => base('swatch', w, h, hex.toUpperCase(), { meta: { hex } });
export const sticker = (shape, side = 84) => base('sticker', side, side, shape, { meta: { shape } });
export const clip = (name, w = 480) => fromFile('video', join(CLIPS, `${name}.webm`), w, Math.round(w * 9 / 16), name === 'jelly' ? 'Deep water' : 'Lavender', { duration: name === 'jelly' ? 8 : 4 });
export const tune = (name = 'Porch tune', w = 264) => fromFile('audio', join(MADE, 'tune.wav'), w, 157, name, { duration: 16 });
export const shape = (name, side = 224) => fromFile('model', join(MADE, `${name}.ply`), side, side, `${name}.ply`);
/** The words the last shot moves out from (titles.mjs draws them). */
export const words = w => fromFile('image', join(MADE, 'words.png'), w, w * 9 / 16, 'Never run out');
export const cutout = (name, side = 240) => { const { w, h } = cutSizes[name], k = side / Math.sqrt(w * h); return fromFile('image', join(MADE, `${name}.webp`), Math.round(w * k), Math.round(h * k), 'Cut-out', { bare: true }); };
export const fence = (name, x, y, w, h, tint) => base('fence', w, h, name, { x, y, meta: tint ? { tint } : {} });
export const title = (name, x, y, w = 300, h = 150) => base('title', w, h, name, { id: '__title__', x, y });
export const at = (it, x, y, rot = 0, w = 0) => { if (w) { it.h = Math.round(it.h * w / it.w); it.w = w; } return Object.assign(it, { x, y, rot }); };

/** Lay cards out as the app's own Arrange does. `wide` gives them all one width first, for close columns. */
export function laid(items, name, center = { x: 0, y: 0 }, spacing = 24, { wide, ...more } = {}) {
  if (wide) for (const it of items) { if (it.type !== 'swatch') it.h = Math.round(it.h * wide / it.w); it.w = wide; }
  arrange(items, { name, center, spacing, ...more }).forEach((p, i) => { items[i].x = Math.round(p.x); items[i].y = Math.round(p.y); });
  return items;
}

export async function pack(file, { name, items, joins = [], whimsy = 1, palette = 'neutral', auto = false, dark = false, vars = {}, view = { x: 0, y: 0, zoom: 1 }, settings = {}, arrangement = 'masonry', wallpaper, inside = {} }) {
  const used = new Map();
  const written = b => {
    b.items.forEach((it, i) => { it.z = it.type === 'fence' ? -100 + i : i + 1; if (it.file) used.set(it.asset.hash, asset(it.file)); });
    const clean = b.items.map(({ file: _, ...it }) => it), v = b.view ?? { x: 0, y: 0, zoom: 1 };
    return {
      title: b.name, view: { pan: { x: v.x, y: v.y }, zoom: v.zoom },
      settings: { grid: true, axes: false, snap: b.whimsy === 2, hud: false, gridStyle: 'dots', gridStep: 64, spacing: 24, web: true, ...b.settings,
        appearance: { palette: b.palette ?? 'neutral', vars: b.vars ?? {}, whimsy: b.whimsy ?? 1, ...(b.auto ? {} : { auto: false }), ...(b.dark ? { dark: true } : {}) } },
      arrangement, items: clean, layouts: { desktop: clean.map(({ id, x, y, w, h, rot, z }) => ({ id, x, y, w, h, rot, z })) },
      connections: b.joins ?? [], paletteSources: 24, mediaFit: 'cover', titleHidden: !b.items.some(i => i.type === 'title'), ...(b.wallpaper ? { wallpaper: b.wallpaper } : {}),
      ...(b.ownLook ? { ownLook: true } : {}),
    };
  };
  const board = written({ name, items, joins, whimsy, palette, auto, dark, vars, view, settings, wallpaper });
  const children = Object.entries(inside).map(([id, b]) => [id, written(b), b.thumb]);
  const when = '2026-09-12T09:00:00.000Z';
  const zip = await writeZip([
    ['mimetype', Buffer.from('application/vnd.mbrd+zip')],
    ['manifest.json', Buffer.from(JSON.stringify({ format: 'mbrd', version: 1, app: 'mbrd trailer', created: when, modified: when, title: name, requires: children.length ? ['boards'] : [] }))],
    ['board.json', Buffer.from(JSON.stringify(board))],
    ...children.flatMap(([id, doc, thumb]) => [[`boards/${id}/board.json`, Buffer.from(JSON.stringify(doc))], ...(thumb ? [[`boards/${id}/thumbnail.webp`, readFileSync(thumb)]] : [])]),
    ...[...used.values()].map(a => [`assets/${a.hash}.${a.ext}`, a.bytes]),
  ].map(([name, data]) => ({ name, data, compress: false })));
  const to = join(OUT, `${file}.mbrd`);
  writeFileSync(to, Buffer.from(await zip.arrayBuffer()));
  return to;
}

/** Each photo's mean colour as hue, saturation and value. */
export async function hues(list) {
  return Promise.all(list.map(async it => {
    const { data } = await sharp(it.file).resize(1, 1, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const [r, g, b] = [...data].map(c => c / 255), max = Math.max(r, g, b), d = max - Math.min(r, g, b);
    const h = 60 * (!d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4);
    return { it, h, s: max && d / max, v: max };
  }));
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
  pot('Jug', [0.0, 0.5, 0.74, 0.82, 0.66, 0.5, 0.46, 0.52], [44, 92, 128], [226, 234, 236], 0.025);
  pot('Lamp', [0.0, 0.6, 0.3, 0.12, 0.1, 0.12, 0.5, 0.9, 0.62, 0.3], [232, 178, 48], [246, 232, 190]);
  ply('Knot', 260, 22, (u, v) => {
    const t = -u * TAU, a = v * TAU, f = q => { const r = 1 + 0.42 * Math.cos(3 * q); return [r * Math.cos(2 * q), 0.55 * Math.sin(3 * q), r * Math.sin(2 * q)]; };
    const p = f(t), q = f(t + 0.01), d = p.map((c, i) => q[i] - c), l = Math.hypot(...d), T = d.map(c => c / l);
    const N0 = [p[0], 0, p[2]], k = N0[0] * T[0] + N0[2] * T[2], N1 = [N0[0] - k * T[0], -k * T[1], N0[2] - k * T[2]], m = Math.hypot(...N1), N = N1.map(c => c / m);
    const B = [T[1] * N[2] - T[2] * N[1], T[2] * N[0] - T[0] * N[2], T[0] * N[1] - T[1] * N[0]];
    return p.map((c, i) => c + 0.2 * (Math.cos(a) * N[i] + Math.sin(a) * B[i]));
  }, u => mix([224, 84, 110], [84, 96, 214], (1 + Math.sin(u * TAU * 2)) / 2));
  ply('Shell', 220, 30, (u, v) => { const t = u * TAU * 3.2, g = Math.exp(0.13 * t) * 0.09, a = v * TAU; return [g * (1.5 + Math.cos(a)) * Math.cos(-t), 1.9 - g * (3.1 + Math.sin(a) * 1.0), g * (1.5 + Math.cos(a)) * Math.sin(-t)]; },
    (u, v) => mix([250, 226, 204], [196, 110, 88], (1 + Math.sin(u * 150)) / 2 * 0.8));
  ply('Hills', 90, 90, (u, v) => { const x = u * 2 - 1, z = 1 - v * 2, h = 0.34 * Math.sin(x * 3.1 + 1) * Math.cos(z * 2.7) + 0.13 * Math.sin(x * 8 + z * 5) + 0.05 * Math.cos(z * 17 - x * 6); return [x, Math.max(-0.16, h), z]; },
    (u, v) => { const x = u * 2 - 1, z = 1 - v * 2, h = 0.34 * Math.sin(x * 3.1 + 1) * Math.cos(z * 2.7) + 0.13 * Math.sin(x * 8 + z * 5); return h < -0.15 ? [74, 142, 178] : h < 0.1 ? [116, 156, 84] : h < 0.28 ? [168, 142, 98] : [244, 244, 240]; });
}

/** The hero of the film: a blue three-seat sofa out of rounded boxes, [middle], [half size], corner, colour. */
function makeSofa() {
  const blue = [52, 104, 158], deep = [38, 80, 128], light = [72, 128, 184], wood = [122, 82, 50], orange = [226, 122, 44];
  const boxes = [
    [[0, 0.40, 0.02], [1.30, 0.13, 0.50], 0.06, deep], [[0, 0.82, -0.40], [1.22, 0.42, 0.15], 0.13, blue],
    [[-1.30, 0.62, 0.02], [0.17, 0.36, 0.55], 0.15, blue], [[1.30, 0.62, 0.02], [0.17, 0.36, 0.55], 0.15, blue],
    ...[-0.74, 0, 0.74].flatMap(x => [[[x, 0.63, 0.12], [0.365, 0.12, 0.44], 0.09, light], [[x, 0.98, -0.20], [0.355, 0.27, 0.13], 0.12, light]]),
    [[-0.86, 0.93, 0.10], [0.22, 0.22, 0.085], 0.084, orange],
    ...[[-1.25, 0.42], [1.25, 0.42], [-1.25, -0.40], [1.25, -0.40]].map(([x, z]) => [[x, 0.13, z], [0.05, 0.15, 0.05], 0.03, wood]),
  ];
  const verts = [], faces = [], n = 14;
  for (const [at, half, r, colour] of boxes) for (let axis = 0; axis < 3; axis++) for (const side of [-1, 1]) {
    const first = verts.length, [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
    // Close steps at the edges, where the corner turns, and one long one between them.
    const step = (k, h) => { const m = n / 2, a = Math.abs(k - m) / m; return Math.sign(k - m) * (a <= 1 / m ? h - r : h - r + r * Math.tan((a - 1 / m) / (1 - 1 / m) * Math.PI / 4)) * (k === m ? 0 : 1); };
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
      const p = []; p[axis] = side * half[axis]; p[u] = step(i, half[u]); p[v] = step(j, half[v]);
      const inner = p.map((c, k) => Math.min(half[k] - r, Math.max(r - half[k], c))), d = p.map((c, k) => c - inner[k]), l = Math.hypot(...d) || 1;
      // Woven: a little lighter and darker from thread to thread.
      const weave = 1 + 0.05 * Math.sin(i * 2.4) * Math.sin(j * 2.4);
      verts.push([...inner.map((c, k) => (at[k] + c + d[k] / l * r).toFixed(4)), ...colour.map(c => Math.round(Math.min(255, c * weave)))].join(' '));
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const a = first + i * (n + 1) + j, b = a + n + 1, q = side > 0 ? [a, b, b + 1, a + 1] : [a, a + 1, b + 1, b];
      faces.push(`3 ${q[0]} ${q[1]} ${q[2]}`, `3 ${q[0]} ${q[2]} ${q[3]}`);
    }
  }
  writeFileSync(join(MADE, 'Sofa.ply'), ['ply', 'format ascii 1.0', `element vertex ${verts.length}`, 'property float x', 'property float y', 'property float z',
    'property uchar red', 'property uchar green', 'property uchar blue', `element face ${faces.length}`, 'property list uchar int vertex_indices', 'end_header', ...verts, ...faces, ''].join('\n'));
}

const WALL = join(ROOT, 'web', 'assets', 'img', 'wallpaper');
const cutSizes = {};
/** The app's wallpaper cut-outs, one piece each, as WebP. */
export const CUTS = [
  'red-5-2', 'red-5-1', 'red-4-0', 'red-3-1', 'orange-7-0', 'orange-7-3', 'orange-6-0', 'orange-1-3', 'orange-3-2', 'orange-5-1', 'orange-7-1', 'brown-2-2',
  'yellow-3-0', 'yellow-3-2', 'yellow-1-1', 'yellow-2-2', 'yellow-4-3', 'yellow-5-0', 'brown-5-0', 'green-8-2', 'green-9-0', 'green-9-3', 'green-2-1', 'green-1-1',
  'green-6-2', 'green-7-0', 'green-5-2', 'green-10-2', 'green-6-1', 'green-5-5', 'grey-3-1', 'grey-5-5', 'blue-2-1', 'blue-1-1', 'blue-4-0', 'blue-3-2',
  'blue-4-2', 'blue-5-1', 'blue-2-0', 'blue-2-7', 'purple-1-2', 'purple-4-2', 'purple-2-2', 'purple-3-1', 'purple-6-0', 'purple-5-4', 'pink-6-2', 'pink-6-0',
  'pink-6-1', 'pink-1-2', 'pink-1-4', 'pink-1-7', 'pink-1-0', 'pink-3-2', 'pink-8-1', 'pink-8-0', 'pink-2-2', 'pink-4-0', 'white-3-2', 'white-1-0',
  'white-6-0', 'white-5-2', 'grey-2-0', 'grey-2-2', 'grey-2-6', 'grey-5-1', 'black-2-0', 'black-3-2', 'black-3-1', 'black-1-0', 'black-5-4', 'brown-3-2', 'brown-3-5', 'brown-2-1'];
async function makeCuts() {
  const have = new Set(readdirSync(WALL));
  for (const n of [...CUTS]) {
    if (!have.has(`${n}.avif`)) { CUTS.splice(CUTS.indexOf(n), 1); continue; }
    const to = join(MADE, `${n}.webp`);
    // Windows holds a file just written for a moment, so what is there is kept.
    if (!existsSync(to)) await sharp(join(WALL, `${n}.avif`)).trim().webp({ quality: 90 }).toFile(to);
    const { width, height } = await sharp(to).metadata();
    cutSizes[n] = { w: width, h: height };
  }
}

/** Every picture and clip on the boards packed so far, as its path under source/. */
export const used = () => new Set([...files.keys()].map(f => f.slice(join(HERE, 'source').length + 1).replaceAll('\\', '/')));

/** Make what is made here, then pack `scenes` (scenes.mjs). */
export async function make(scenes) {
  if (!existsSync(join(MADE, 'tune.wav'))) makeTune();
  if (!existsSync(join(MADE, 'Hills.ply'))) makeShapes();
  makeSofa();
  await makeCuts();
  for (const [file, spec] of Object.entries(scenes)) await pack(file, await spec());
}

// Scratch: fill the letter from nearly all the cut-outs. No picture twice. Big first, then small, then every piece nudges and grows until it is snug.
// Usage: node pack2.cjs <set> <seed>
const sharp = require('J:/Projekti/mbrd/desktop/node_modules/sharp'); const fs = require('fs'), path = require('path');
const P = 'J:/Projekti/mbrd/research/wallpaper-photos/parts/', here = f => path.join(__dirname, f);
const W = 1000, H = 640, K = 2.4;
// name, or name@share to keep only the top share of it (the flower without its stem).
const L = {
  bloom: 'black-1-2b-z-400@.31 black-1-2c-z-400@.3 black-3-b-z-300@.35 black-3-c-z-300@.5 blue-1-1b-z-400 blue-1-1c-z-400 blue-1-a-z-200 blue-1-a-q-200 blue-3-1a-z-400@.27 blue-3-1b-z-400@.27 blue-3-1c-z-400@.27 blue-3-c-z-300@.33 blue-3-b-z-300@.62 orange-1-a-q-200@.68 orange-1-b-q-200@.68 orange-1-b-z-200@.72 pink-1-1b-z-400 pink-1-1c-z-400@.88 pink-1-a-z-300@.9 pink-1-b-q-200@.32 pink-1-b-z-200@.42 pink-1-b-z-300@.45 pink-3-1b-z-500@.62 pink-3-1a-z-500@.68 pink-3-3a-z-500@.9 pink-3-3b-z-500 pink-3-3c-z-500 pink-4-1a-z-500@.93 pink-4-1b-z-500@.65 pink-4-1c-z-500@.93 pink-4-2c-z-500@.52 pink-4-3b-z-500@.47 purple-1-2a-z-400@.26 purple-1-2c-z-400@.26 red-1-a-q-200 red-1-a-z-200 red-3-2a-z-500@.44 red-3-2b-z-500@.44 red-3-3b-z-500@.5 red-3-4a-z-500@.46 red-3-c-z-300@.57 white-1-1b-z-400@.48 white-1-2b-z-400 white-1-2c-z-400 white-1-a-q-200@.68 white-1-a-z-200@.78 white-1-c-q-200 white-1-c-z-200@.78 white-3-1b-z-400@.6 green-6-b-z-301@.37',
  spray: 'black-3-a-z-300 black-3-1b-z-400 blue-1-2a-z-400 blue-1-2b-z-400 blue-1-2c-z-400 pink-3-2c-z-500@.6 pink-4-3a-z-500 pink-4-puff-0 purple-1-1a-z-400 purple-1-1b-z-400 purple-1-1c-z-400 purple-1-a-z-200 purple-1-a-q-200 purple-1-b-q-200@.75 purple-1-b-z-200@.8 purple-1-b-z-301@.8 purple-1-c-z-200@.64 red-3-1a-q-600 red-3-1c-q-600@.72 red-3-1b-z-400 white-1-1a-z-400 white-3-b-z-300 white-3-c-z-300 yellow-3-1a-z-400 yellow-3-1b-z-400 yellow-3-a-z-300 yellow-3-b-z-300 yellow-3-c-z-300 yellow-3-c-z-301 green-6-1a-z-400 green-6-1b-z-400 green-6-a-z-300',
  leaf: 'black-1-c-q-200 black-1-c-z-300 blue-1-c-q-200 blue-1-c-z-200 green-1-a-q-200@.83 green-1-a-z-200@.78 green-1-c-q-200@.72 green-2-1a-z-400@.66 green-2-1b-z-400@.62 green-2-2b-z-400@.88 green-2-a-q-200@.88 green-2-b-z-200@.86 green-3-2a-z-400 green-3-2b-z-400 green-3-2c-z-400 green-3-a-q-200 green-3-b-q-200 green-3-c-q-200 green-4-1b-z-400 green-4-2b-z-400 green-4-1c-z-400 green-4-a-q-200 green-4-a-z-200 green-4-b-q-200 green-4-c-q-200 green-4-c-z-300 green-6-1c-z-400 green-7-1a-z-400 green-7-1b-z-400 green-7-3a-z-500 green-7-c-z-300 grey-1-1a-z-400 grey-1-1b-z-400 grey-1-2a-z-400 grey-1-2b-z-400 grey-1-2c-z-400 grey-1-a-z-200 grey-1-c-z-200 orange-1-c-q-200 orange-1-c-z-200 pink-1-c-q-200 pink-1-c-z-200 red-1-c-q-200 red-1-c-z-200',
  autumn: 'brown-1-1b-z-400 brown-1-a-q-200 brown-1-a-z-300 brown-1-b-q-200 brown-1-b-z-200 brown-1-2a-z-400 brown-1-2b-z-400 brown-1-c-z-200 brown-2-1c-z-400 brown-2-2a-z-400 brown-2-2b-z-400 brown-2-a-q-200 brown-2-a-z-200 brown-2-b-z-200 brown-2-b-z-300 brown-2-b-z-301 brown-2-c-q-200 brown-2-c-z-200 brown-3-1a-z-400@.7 brown-3-1b-z-400@.65 brown-3-1c-z-400@.65 brown-3-a-z-300 brown-3-b-z-300 brown-3-c-z-301 green-2-c-z-301@.88 orange-2-2a-z-400 orange-2-2b-z-400 orange-2-a-q-200@.8 orange-2-a-z-200@.76 orange-2-b-q-200@.76 orange-2-b-z-200@.77 orange-2-c-q-200@.8 orange-2-c-z-200@.74 orange-2-c-z-301@.74 orange-3-1a-q-600 orange-3-1b-q-600 orange-3-1c-q-600 orange-3-2a-q-600 orange-3-2b-q-600 orange-3-2c-q-600 yellow-1-a-q-200@.64 yellow-1-a-z-200 yellow-1-b-q-200 yellow-1-b-z-200@.64 yellow-1-c-q-200 yellow-1-c-z-300@.62 yellow-1-b-z-301@.75',
  stone: 'grey-2-a-q-200 grey-2-a-z-200 grey-2-a-z-301 grey-2-b-q-200 grey-2-b-z-200 grey-2-b-z-301 grey-2-c-q-200 grey-2-c-z-200 grey-2-c-z-301 blue-2-a-q-200 blue-2-a-z-200 blue-2-a-z-301 blue-2-b-q-200 blue-2-b-z-200 blue-2-c-q-200 blue-2-c-z-301 green-5-a-q-200 green-5-a-z-200 green-5-a-z-300 green-5-b-q-200 green-5-b-z-300 green-5-c-q-200 green-5-c-z-200 green-5-c-z-300 green-5-c-z-301 pink-2-c-q-200 pink-2-c-z-200',
  shell: 'grey-2-2a-z-400 grey-2-2b-z-400 grey-2-2c-z-400',
  gem: 'black-2-b-z-300 black-2-a-z-300 blue-2-2a-z-400 blue-2-2c-z-400 green-5-2a-z-400 green-5-2c-z-400 pink-2-2a-z-400 pink-2-2c-z-400 pink-2-b-q-200 pink-2-a-q-200 purple-2-2a-z-400 purple-2-2c-z-400 purple-2-a-q-200 purple-2-a-z-300 purple-2-b-q-200 purple-2-c-z-301 red-2-1c-q-600 red-2-a-q-200 red-2-c-q-200 red-4-1a-z-500 red-4-3b-z-500 red-4-3c-z-500 red-4-2b-z-500 white-2-2c-z-400 white-2-b-q-200 white-2-a-q-200 white-2-c-q-200 yellow-2-2a-z-400 yellow-2-b-q-200 yellow-2-c-q-200 yellow-2-a-q-200 yellow-2-a-z-200',
};
const T = [[215, 4, .84], [165, 7, .84], [125, 11, .84], [92, 15, .84], [66, 20, .83], [46, 26, .82], [32, 24, .82]];
const SETS = {
  garden: { from: 'bloom spray leaf', tiers: [[150, 5, .82], ...T.slice(2)], like: 1.5 }, autumn: { from: 'autumn', tiers: T },
  stones: { from: 'stone shell gem', tiers: [[170, 4, .87], [135, 8, .86], [105, 12, .86], [80, 16, .85], [58, 20, .85], [40, 26, .84]] },
  all: { from: 'bloom spray leaf autumn stone shell gem', tiers: [[190, 2, .84], [150, 6, .83], ...T.slice(2)], like: 1.35 },
  sweep: { from: 'bloom spray leaf autumn stone gem', tiers: T, sweep: ['pink', 'red', 'orange', 'yellow', 'green', 'blue', 'purple'] },
};
const [, , SET, SEED = '1', BIG = '95'] = process.argv, S = SETS[SET]; const TW = SET === 'stones' || SET === 'autumn' ? 2 : 1; S.tiers = [[1, 7, .85], [.8, 14, .85], [.62, 24, .85], [.46, 34, .84], [.33, 44, .84], [.24, 50, .83]].map(([k, n, f]) => [BIG * k, Math.round(n * 95 / BIG), f]);
let q = +SEED * 0x9e3779b9 | 0;
const rnd = () => { q = q + 0x6d2b79f5 | 0; let t = Math.imul(q ^ q >>> 15, 1 | q); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const N = 40;
const load = async spec => {
  const [name, top] = spec.split('@'); let img = sharp(P + name + '.webp').ensureAlpha(); const m = await img.metadata();
  if (top) img = sharp(await img.extract({ left: 0, top: 0, width: m.width, height: Math.round(m.height * top) }).png().toBuffer());
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true }), A = (x, y) => data[(y * info.width + x) * 4 + 3];
  for (let i = 3; i < data.length; i += 4) data[i] = Math.max(0, Math.min(255, (data[i] - 60) / 195 * 255));
  let x0 = 1e9, x1 = 0, y0 = 1e9, y1 = 0;
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) if (A(x, y) > 120) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const w = x1 - x0 + 1, h = y1 - y0 + 1, png = await sharp(data, { raw: info }).extract({ left: x0, top: y0, width: w, height: h }).png().toBuffer();
  const long = Math.max(w, h), step = long / N, pts = [], c = [0, 0, 0];
  for (let y = step / 2; y < h; y += step) for (let x = step / 2; x < w; x += step) {
    const X = x0 + (x | 0), Y = y0 + (y | 0);
    if (A(X, Y) > 120) { pts.push([(x - w / 2) / long, (y - h / 2) / long]); for (let k = 0; k < 3; k++) c[k] += data[(Y * info.width + X) * 4 + k]; }
  }
  return { name, colour: name.split('-')[0], kind: name.split('-').slice(0, 3).join('-').replace(/([12345])[abcd]/, '$1x'), png, w, h, long, pts, rgb: c.map(v => v / pts.length), used: 0, like: S.like && L.bloom.split(' ').includes(spec) ? S.like : 1 };
};
(async () => {
  let specs = S.from.split(' ').flatMap(k => L[k].split(' ')); if (S.sweep) specs = specs.filter(s => S.sweep.includes(s.split('-')[0]));
  const pieces = await Promise.all(specs.map(load));
  const g = await sharp(here('mask.png')).greyscale().raw().toBuffer(), letter = new Uint8Array(W * H), taken = new Uint16Array(W * H); let area = 0;
  for (let i = 0; i < W * H; i++) if (g[i] < 128) { letter[i] = 1; area++; }
  const placed = [];
  const stamp = (b, d) => {
    const c = Math.cos(b.a) * b.z, s = Math.sin(b.a) * b.z, rad = Math.ceil(1 + b.z / N * .75);
    for (const [x, y] of b.p.pts) { const X = Math.round(b.cx + x * c - y * s), Y = Math.round(b.cy + x * s + y * c); for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) if (dx * dx + dy * dy <= rad * rad) { const i = (Y + dy) * W + X + dx; if (i >= 0 && i < W * H) taken[i] += d; } }
  };
  const fit = (p, cx, cy, z, a, inside) => { // share of the piece inside the letter, or -1
    const c = Math.cos(a) * z, s = Math.sin(a) * z, n = p.pts.length, lim = n * (1 - inside); let bad = 0;
    for (const [x, y] of p.pts) { const X = Math.round(cx + x * c - y * s), Y = Math.round(cy + x * s + y * c); if (X < 4 || Y < 4 || X > W - 5 || Y > H - 5 || taken[Y * W + X]) return -1; if (!letter[Y * W + X] && ++bad > lim) return -1; }
    return 1 - bad / n;
  };
  const kinds = {};
  for (const [size, want, inside] of S.tiers) {
    for (let count = 0, fails = 0; count < want && fails < 3;) {
      const F = []; for (let i = 0; i < W * H; i++) if (letter[i] && !taken[i]) F.push(i); let best = null;
      for (let t = 0; t < 6000; t++) {
        const p = pieces[rnd() * pieces.length | 0]; if (p.used >= TW || (kinds[p.kind] || 0) > 4) continue;
        const i = F[rnd() * F.length | 0], cx = i % W + (rnd() - .5) * 16, cy = (i / W | 0) + (rnd() - .5) * 16, off = S.sweep ? Math.abs(cx / W * S.sweep.length - .5 - S.sweep.indexOf(p.colour)) : 0;
        if (off > .95) continue;
        const thin = p.pts.length / N / N, z = size * (.85 + rnd() * .3) * (thin < .3 ? 1.35 : 1), a = rnd() * Math.PI * 2, f = fit(p, cx, cy, z, a, inside); if (f < 0) continue;
        let same = 0; if (!S.sweep) for (const b of placed) { const d = Math.hypot(b.cx - cx, b.cy - cy); if (d < 190) same = Math.max(same, (1 - d / 190) * (b.p.kind === p.kind ? 1 : Math.max(0, 1 - Math.hypot(...b.p.rgb.map((v, k) => v - p.rgb[k])) / 90))); }
        const score = p.like * (f - (1 - f) * 1.5) * Math.sqrt(thin) * z / size * (1 - .75 * same) * (1 - .3 * off) * (1 - .2 * (kinds[p.kind] || 0));
        if (!best || score > best.score) best = { p, cx, cy, z, a, score, inside };
      }
      if (!best) { fails++; continue; }
      best.p.used++; kinds[best.p.kind] = (kinds[best.p.kind] || 0) + 1; placed.push(best); stamp(best, 1); count++;
    }
    for (let k = 0; k < 16; k++) for (const b of placed) { // nudge and grow
      stamp(b, -1); let got = null, z0 = b.z;
      for (let t = 0; t < 12; t++) { const z = z0 * (1 + rnd() * .035), n = { cx: b.cx + (rnd() - .5) * 7, cy: b.cy + (rnd() - .5) * 7, z, a: b.a + (rnd() - .5) * .16 }; if (z < Math.max(z0, BIG * 1.25) && fit(b.p, n.cx, n.cy, n.z, n.a, b.inside) >= 0 && (!got || n.z > got.z)) got = n; }
      if (got) Object.assign(b, got); stamp(b, 1);
    }
  }
  const comp = await Promise.all(placed.map(async ({ p, cx, cy, z, a }) => {
    const k = z * K / p.long, small = await sharp(p.png).resize(Math.max(1, Math.round(p.w * k)), Math.max(1, Math.round(p.h * k))).png().toBuffer();
    const b = await sharp(small).rotate(a * 180 / Math.PI, { background: '#0000' }).png().toBuffer(), m = await sharp(b).metadata();
    return { input: b, left: Math.round(cx * K - m.width / 2), top: Math.round(cy * K - m.height / 2) };
  }));
  const out = `${SET}5-${BIG}-${SEED}`;
  fs.writeFileSync(here(out + '.json'), JSON.stringify(placed.map(({ p, cx, cy, z, a }) => [p.name, Math.round(cx), Math.round(cy), Math.round(z), Math.round(a * 180 / Math.PI)])));
  const layer = await sharp({ create: { width: W * K, height: H * K, channels: 4, background: '#0000' } }).composite(comp).png().toBuffer();
  await sharp(layer).toFile(here(out + '-clear.png'));
  await sharp({ create: { width: W * K, height: H * K, channels: 3, background: '#fbf8f1' } }).composite([{ input: layer }]).png().toFile(here(out + '.png'));
  let cov = 0; for (let i = 0; i < W * H; i++) if (letter[i] && taken[i]) cov++;
  console.log(out, placed.length, 'pieces from', pieces.length, 'covers', (cov / area * 100).toFixed(0) + '%');
})();

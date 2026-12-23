// Scratch: the pieces of one letter as fattened pale silhouettes on black sheets, for the image model to turn into paper.
// Usage: node backs.cjs <letter>. Writes backs-<letter>-<n>.png and backs-<letter>.json (sheet, box, piece number).
const sharp = require('J:/Projekti/mbrd/desktop/node_modules/sharp'), fs = require('fs'), path = require('path');
const here = f => path.join(__dirname, f), L = process.argv[2], K = 2.4;
const pack = fs.readFileSync(here('pack5.cjs'), 'utf8'), specs = {};
for (const m of pack.match(/const L = \{[\s\S]*?\n\};/)[0].matchAll(/([a-z]+-\d+-[\w-]+)(@\.\d+)?/g)) specs[m[1]] = m[2] ? +m[2].slice(1) : 1;
const P = 'J:/Projekti/mbrd/research/wallpaper-photos/parts/', W = 1536, H = 1024, GAP = 12;
(async () => {
  const placed = JSON.parse(fs.readFileSync(here(L + '.json'), 'utf8')), items = [];
  for (const [i, [name, , , z]] of placed.entries()) {
    let img = sharp(P + name + '.webp').ensureAlpha(); const m = await img.metadata();
    if (specs[name] < 1) img = sharp(await img.extract({ left: 0, top: 0, width: m.width, height: Math.round(m.height * specs[name]) }).png().toBuffer());
    const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
    for (let j = 3; j < data.length; j += 4) data[j] = Math.max(0, Math.min(255, (data[j] - 60) / 195 * 255));
    const cut = await sharp(data, { raw: info }).png().toBuffer(); let x0 = 1e9, x1 = 0, y0 = 1e9, y1 = 0;
    for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) if (data[(y * info.width + x) * 4 + 3] > 120) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const w = x1 - x0 + 1, h = y1 - y0 + 1, k = z * K / Math.max(w, h), b = 24, pw = Math.round(w * k), ph = Math.round(h * k);
    const png = await sharp(await sharp(cut).extract({ left: x0, top: y0, width: w, height: h }).png().toBuffer()).resize(pw, ph).png().toBuffer();
    // the silhouette, fattened by about b pixels
    const a = await sharp(await sharp(await sharp(png).extractChannel(3).png().toBuffer()).extend({ top: b * 2, bottom: b * 2, left: b * 2, right: b * 2, background: '#000' }).png().toBuffer()).extractChannel(0).blur(b * .75).threshold(14).png().toBuffer();
    fs.writeFileSync(here(`cut/${L}-${i}.png`), png); items.push({ i, w: pw + b * 4, h: ph + b * 4, a, pw, ph });
  }
  items.sort((p, q) => q.h - p.h); let sheet = 0, x = GAP, y = GAP, row = 0; const out = [], comps = [[]];
  for (const t of items) {
    if (x + t.w + GAP > W) { x = GAP; y += row + 6; row = 0; }
    if (y + t.h + 6 > H) { sheet++; comps.push([]); x = GAP; y = GAP; row = 0; }
    comps[sheet].push({ input: t.a, left: x, top: y, blend: 'lighten' }); out.push({ i: t.i, sheet, x, y, w: t.w, h: t.h, pw: t.pw, ph: t.ph }); x += t.w + 6; row = Math.max(row, t.h);
  }
  for (const [n, c] of comps.entries()) await sharp(await sharp({ create: { width: W, height: H, channels: 3, background: '#050505' } }).composite(c).png().toBuffer()).linear(.9, 5).png().toFile(here(`fat-${L}-${n}.png`));
  fs.writeFileSync(here(`fat-${L}.json`), JSON.stringify(out)); console.log(L, items.length, 'pieces on', sheet + 1, 'sheets');
})();

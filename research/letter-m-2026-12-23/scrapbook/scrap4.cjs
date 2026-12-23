// Scratch: lay the pieces on the generated paper. Usage: node scrap.cjs <letter> <paper colour|none> <backs 0|1> <page colour> <out>
const sharp = require('J:/Projekti/mbrd/desktop/node_modules/sharp'), fs = require('fs'), path = require('path');
const here = f => path.join(__dirname, f), [, , L, PAPER, BACKS, PAGE, OUT] = process.argv, W = 2400, H = 1536, K = 2.4;
let q = 7; const rnd = () => { q = q + 0x6d2b79f5 | 0; let t = Math.imul(q ^ q >>> 15, 1 | q); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
// The paper was photographed on black: brightness becomes see-through, and the black is taken back out of the edge.
const key = async img => {
  const { data, info } = await img.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const seen = []; for (let i = 0; i < data.length; i += 400) { const m = Math.max(data[i], data[i + 1], data[i + 2]); if (m > 80) seen.push(m); } const M = seen.sort((a, b) => a - b)[seen.length >> 1];
  for (let i = 0; i < data.length; i += 4) { const m = Math.max(data[i], data[i + 1], data[i + 2]), a = Math.max(0, Math.min(1, (m / M - .5) / .3)); if (m < M * .85 && a > 0) for (let k = 0; k < 3; k++) data[i + k] = Math.min(255, data[i + k] * M * .93 / m); data[i + 3] = a * 255; }
  return sharp(data, { raw: info }).png().toBuffer();
};
const shade = async (png, blur, strength) => { // a thin contact shadow, so white paper shows on white paper
  const { width, height } = await sharp(png).metadata(), a = await sharp(await sharp(png).extractChannel(3).png().toBuffer()).blur(blur).linear(strength, 0).extractChannel(0).raw().toBuffer();
  const o = Buffer.alloc(width * height * 4); for (let i = 0; i < a.length; i++) { o[i * 4] = 40; o[i * 4 + 1] = 32; o[i * 4 + 2] = 30; o[i * 4 + 3] = a[i]; } return sharp(o, { raw: { width, height, channels: 4 } }).png().toBuffer();
};
(async () => {
  const placed = JSON.parse(fs.readFileSync(here(L + '.json'), 'utf8')), comp = [];
  if (PAPER !== 'none') {
    const big = await sharp(await key(sharp(here(`thined-${PAPER}.png`)))).resize(Math.round(1536 * 1.6), Math.round(1024 * 1.6)).extract({ left: 29, top: 51, width: W, height: H }).png().toBuffer();
    comp.push({ input: await shade(big, 5, .4), left: 0, top: 4 }, { input: big, left: 0, top: 0 });
  }
  const boxes = JSON.parse(fs.readFileSync(here(`fat-${L}.json`), 'utf8')), sheets = {}, S = +BACKS ? .94 : 1;
  for (const [i, [, cx, cy, z, a]] of placed.entries()) {
    let png = fs.readFileSync(here(`cut/${L}-${i}.png`)), turn = a, m = await sharp(png).metadata();
    if (+BACKS) {
      const b = boxes.find(b => b.i === i), sh = sheets[b.sheet] ??= await key(sharp(here(`done-fat-${L}-${b.sheet}.png`)));
      const back = await sharp(sh).extract({ left: b.x - 3, top: b.y - 3, width: Math.min(b.w + 6, 1536 - b.x + 3), height: Math.min(b.h + 6, 1024 - b.y + 3) }).png().toBuffer();
      const inner = Math.round(m.width * .93), off = (m.width - inner) / 2, offY = m.height * .035; png = await sharp(back).composite([{ input: await sharp(png).resize(inner).png().toBuffer(), left: Math.round(51 + off + (rnd() - .5) * 10), top: Math.round(51 + offY + (rnd() - .5) * 10) }]).png().toBuffer(); turn += (rnd() - .5) * 9; m = await sharp(png).metadata();
    }
    const small = await sharp(png).resize(Math.round(m.width * S)).png().toBuffer(), r = await sharp(small).rotate(turn, { background: '#0000' }).png().toBuffer(), n = await sharp(r).metadata();
    const left = Math.round(cx * K - n.width / 2), top = Math.round(cy * K - n.height / 2);
    comp.push({ input: await shade(r, 2.5, +BACKS ? .42 : .3), left: left, top: top + 3 }, { input: r, left, top });
  }
  const layer = await sharp({ create: { width: W, height: H, channels: 4, background: '#0000' } }).composite(comp).png().toBuffer();
  fs.writeFileSync(here(OUT + '-clear.png'), layer);
  await sharp({ create: { width: W, height: H, channels: 3, background: PAGE } }).composite([{ input: layer }]).png().toFile(here(OUT + '.png'));
})();

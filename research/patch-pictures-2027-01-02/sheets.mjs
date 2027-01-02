// Labelled sheets of every picture, newest group first, to look through: sheets/1.webp and on.
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OUT, sharp } from './lib.mjs';
import { PICTURES } from './place.mjs';
const dir = join(dirname(fileURLToPath(import.meta.url)), 'sheets'), W = 480, H = 300, C = 4, PER = 20;
mkdirSync(dir, { recursive: true });
const all = Object.entries(PICTURES).flatMap(([g, l]) => l.map(([, f], i) => [f, l.length > 1 ? `${g}  ${i + 1}/${l.length}` : g]));
for (let s = 0; s * PER < all.length; s++) {
  const some = all.slice(s * PER, (s + 1) * PER), parts = [];
  for (const [i, [f, label]] of some.entries()) {
    const left = 12 + (i % C) * (W + 12), top = 12 + Math.floor(i / C) * (H + 44);
    parts.push({ input: Buffer.from(`<svg width="${W}" height="30"><text x="2" y="21" font-family="Segoe UI" font-weight="600" font-size="18" fill="#222">${label.replace('&', '&amp;')}</text></svg>`), left, top });
    parts.push({ input: await sharp(join(OUT, `${f}.webp`)).resize(W, H).toBuffer(), left, top: top + 30 });
  }
  await sharp({ create: { width: 12 + C * (W + 12), height: 12 + Math.ceil(some.length / C) * (H + 44), channels: 3, background: '#e9e9e8' } }).composite(parts).webp({ quality: 86 }).toFile(join(dir, `${s + 1}.webp`));
}
process.exit(0);

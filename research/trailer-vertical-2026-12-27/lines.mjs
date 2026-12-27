// The last three lines of the film, in the app's own Vollkorn: source/made/end.png, a cut-out picture that lies on
// the board under the name. A picture, because the app writes no note larger than 14 px on screen at 10%.
//   node research/trailer-vertical-2026-12-27/lines.mjs

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HERE, done, open } from './film.mjs';

const s = await open('/');
const url = await s.page.evaluate(async () => {
  for (const w of [500, 600]) await document.fonts.load(`${w} 100px Vollkorn`, 'mbrd');
  const c = document.createElement('canvas'), x = c.getContext('2d');
  c.width = 1080; c.height = 400;
  x.fillStyle = '#022b2b'; x.textAlign = 'center';
  x.font = '600 90px Vollkorn'; x.fillText('An infinite mood board.', 540, 92);
  x.font = '500 68px Vollkorn'; x.fillText('Free. No account.', 540, 218);
  x.font = '600 74px Vollkorn'; x.fillText('mbrd.valjdakosta.com', 540, 344);
  return c.toDataURL();
});
writeFileSync(join(HERE, 'source', 'made', 'end.png'), Buffer.from(url.split(',')[1], 'base64'));
await s.close();
done();
process.exit(0);

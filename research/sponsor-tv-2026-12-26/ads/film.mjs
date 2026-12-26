// Films the ads into web/assets/img/tv: node film.mjs [name…] [--look]. Every frame
// is drawn on its own, so a slow PC makes the same clip. --look only writes 16 frames
// of each to the temp folder. Needs Playwright (desktop/) and ffmpeg; the sites' own
// files are in site/, not in git.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const here = fileURLToPath(new URL('.', import.meta.url)), root = here + '../../../';
const { chromium } = createRequire(process.env.MBRD_DESKTOP ?? root + 'desktop/package.json')('playwright');
const look = process.argv.includes('--look'), names = process.argv.slice(2).filter(a => !a.startsWith('--'));
/** The second each still is taken at, how hard each clip is pressed, and its
 *  frames a second where that is not 12. */
const ADS = { kosta: [9, 36], links: [7, 34], omar: [2.5, 34], analyser: [7.9, 34], horse: [8.1, 34], fire: [2, 36, 18], testcard: [0, 30] };
const tmp = (process.env.TEMP ?? here) + '/tv-ads/';
const b = await chromium.launch({ channel: 'msedge', headless: true, args: ['--allow-file-access-from-files'] });
await Promise.all((names.length ? names : Object.keys(ADS)).map(async n => {
  const p = await b.newPage({ viewport: { width: 640, height: 480 } });
  p.on('pageerror', e => console.log(n, e.message)); p.on('requestfailed', r => console.log(n, 'missing', r.url()));
  await p.goto(`file:///${here.replaceAll('\\', '/')}${n}.html#film`); await p.waitForFunction('window.loaded', null, { timeout: 15000 });
  const FPS = ADS[n][2] ?? 12, dur = await p.evaluate('DUR'), count = look ? 16 : Math.round(dur * FPS);
  rmSync(tmp + n, { recursive: true, force: true }); mkdirSync(tmp + n, { recursive: true });
  for (let i = 0; i < count; i++) { await p.evaluate(t => draw(t), look ? (i + 0.5) * dur / count : i / FPS); await p.screenshot({ path: `${tmp}${n}/${String(i).padStart(3, '0')}.png` }); }
  if (look) return;
  const [still, crf] = ADS[n], to = `${root}web/assets/img/tv/${n}`, ff = (...a) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a], { stdio: ['ignore', 'inherit', 'ignore'] });
  ff('-framerate', FPS, '-i', `${tmp}${n}/%03d.png`, '-c:v', 'libsvtav1', '-crf', crf, '-preset', '4', '-pix_fmt', 'yuv420p', '-loop', '0', `${to}.avif`);
  ff('-i', `${tmp}${n}/${String(Math.floor(still * FPS)).padStart(3, '0')}.png`, '-c:v', 'libwebp', '-quality', '80', `${to}.webp`);
}));
await b.close();

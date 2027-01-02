// The Windows app's own title bar: the shell of commit 294, run hidden (desktop-hidden.cjs) on a
// data folder of its own in temp. Needs its desktop/ unpacked beside web/.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { existsSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OUT, P, ROOT, pack, rows, sharp, N, T, TUNE } from './lib.mjs';

const N_ = process.argv[2] ?? '294', dir = `J:/cache/temp/mbrd-old/${N_}/desktop`, mods = join(ROOT, 'desktop', 'node_modules');
const require = createRequire(join(ROOT, 'desktop', 'package.json')), { _electron } = require('playwright');
if (!existsSync(join(dir, 'node_modules'))) symlinkSync(mods, join(dir, 'node_modules'), 'junction');
execFileSync(process.execPath, [join(mods, 'esbuild', 'bin', 'esbuild'), 'main.ts', 'preload.ts', '--bundle', '--platform=node', '--format=cjs', '--target=node20', '--external:electron', '--external:sharp', '--external:onnxruntime-node', '--external:electron-updater', '--outdir=dist'], { cwd: dir, stdio: 'inherit' });
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({ executablePath: require('electron'), args: ['-r', join(ROOT, 'research/patch-pictures-2027-01-02/desktop-hidden.cjs'), `--user-data-dir=J:/cache/temp/mbrd-desk-${N_}-${Date.now()}`, '--force-device-scale-factor=2', dir], cwd: dir, env, timeout: 25000 });
try {
  const page = await app.firstWindow();
  await page.waitForFunction(() => !!window.mbrd?.cmds && !document.getElementById('splash'), null, { timeout: 20000 });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 0, y: 0, width: 1280, height: 800 })); await page.waitForTimeout(800);
  const body = await pack({ items: rows([[P('sea-1050'), P('sea-870'), T(0, 0, 360, 130), P('sea-1069')], [TUNE(0, 0), N('# Paint\nthe blue of the door, not of the water', 0, 0, 1, 210, 200), P('sea-49'), P('sea-846')]]) });
  await page.evaluate(b64 => {
    const dt = new DataTransfer(); dt.items.add(new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], 'By the sea.mbrd', { type: 'application/vnd.mbrd+zip' }));
    for (const type of ['dragover', 'drop']) document.body.dispatchEvent(new DragEvent(type, { dataTransfer: dt, clientX: 600, clientY: 400, bubbles: true, cancelable: true }));
  }, body.toString('base64'));
  await page.waitForTimeout(2500); await page.evaluate(() => window.mbrd.cmds.canvas()); await page.waitForTimeout(900); await page.evaluate(() => window.mbrd.cmds.fit()); await page.waitForTimeout(3500);
  await page.evaluate(() => { for (const e of document.querySelectorAll('#toast, .toast, #scale-bar')) e.style.setProperty('visibility', 'hidden', 'important'); });
  const shot = await app.evaluate(async ({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; return { seen: w.isVisible(), png: (await w.webContents.capturePage(undefined, { stayHidden: true })).toPNG().toString('base64') }; });
  console.log('window visible:', shot.seen);
  const png = Buffer.from(shot.png, 'base64'), m = await sharp(png).metadata(); console.log(m.width, m.height);
  writeFileSync(`J:/cache/temp/peek/desk-${N_}.png`, png);
  const w = 1500;
  await sharp(png).extract({ left: m.width - w, top: 0, width: w, height: Math.round(w / 1.6) }).resize(880, 550).webp({ quality: 86 }).toFile(join(OUT, `${N_}-titlebar.webp`));
} catch (e) { console.log('FAILED', e.message.slice(0, 400)); }
await app.close(); process.exit(0);

// The filmed take, encoded: trailer-silent.mp4, contact-sheet.png, and safe.png, the same frames with what the
// apps lay over a film drawn on. There is nothing to cut: the film is one take, the length edit.json says.
//   node research/trailer-vertical-2026-12-27/cut.mjs

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HERE, SHOTS, sharp } from './film.mjs';

const { frames, sheet } = JSON.parse(readFileSync(join(HERE, 'edit.json'))), out = join(HERE, 'trailer-silent.mp4');
// The take counts from 1: its first frame is the one before anything has moved.
execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', join(SHOTS, 'take.mkv'), '-vf', 'fps=60,scale=1080:1920:flags=lanczos,setsar=1', '-frames:v', String(frames), '-an',
  '-c:v', 'h264_nvenc', '-preset', 'p7', '-tune', 'hq', '-rc', 'vbr', '-cq', '15', '-b:v', '0', '-maxrate', '60M', '-bufsize', '120M', '-spatial-aq', '1', '-temporal-aq', '1', '-bf', '3', '-g', '60', '-profile:v', 'high', '-pix_fmt', 'yuv420p',
  '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-movflags', '+faststart', out], { stdio: 'inherit' });

const TW = 270, TH = 480, BAR = 28, COLS = 10;
// Dark: the most that Reels, TikTok and Shorts cover between them (guides of 2026; the platforms give few numbers): 270 px at the
// top, 384 at the foot, 130 at the right, and of that the buttons only over the lower half. Dashed: the foot of Meta's box for ads.
const cover = `<rect width="1080" height="270"/><rect y="1536" width="1080" height="384"/><rect x="950" y="800" width="130" height="736"/>`;
const over = Buffer.from(`<svg width="${TW}" height="${TH}" viewBox="0 0 1080 1920"><g fill="#000" fill-opacity=".45">${cover}</g><path d="M0 1248H1080" stroke="#d00" stroke-width="6" stroke-dasharray="24 18"/></svg>`);
for (const [name, lay] of [['contact-sheet', []], ['safe', [{ input: over }]]]) {
  const comp = [];
  for (const [i, f] of sheet.entries()) {
    const left = (i % COLS) * (TW + 8), top = Math.floor(i / COLS) * (TH + BAR + 8);
    const png = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(Math.max(0, f - 0.5) / 60), '-i', out, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-'], { maxBuffer: 1 << 26 });
    comp.push({ input: await sharp(await sharp(png).resize(TW, TH).toBuffer()).composite(lay).toBuffer(), left, top: top + BAR });
    comp.push({ input: Buffer.from(`<svg width="${TW}" height="${BAR}"><text x="2" y="20" font-family="Arial" font-size="17" fill="#111">${(f / 60).toFixed(2)} s</text></svg>`), left, top });
  }
  await sharp({ create: { width: COLS * (TW + 8) - 8, height: Math.ceil(sheet.length / COLS) * (TH + BAR + 8), channels: 3, background: '#fff' } }).composite(comp).png().toFile(join(HERE, `${name}.png`));
}

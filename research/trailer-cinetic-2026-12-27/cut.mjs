// Cuts the filmed shots to edit.json: trailer-silent.mp4 and contact-sheet.png.
//   node research/trailer-cinetic-2026-12-27/cut.mjs        ROUGH=1 cuts the small shots to rough.mp4

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HERE, ROUGH, SHOTS, sharp } from './film.mjs';

const edit = JSON.parse(readFileSync(join(HERE, 'edit.json')));
const FPS = 60, W = ROUGH ? 640 : 1920, H = W * 9 / 16, out = join(HERE, ROUGH ? 'rough.mp4' : 'trailer-silent.mp4');

let at = 0;
const cuts = edit.cuts.map(c => { const a = at; at += c.frames; return { ...c, a }; }), total = at;
for (const c of cuts) {
  const have = Math.round(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', join(SHOTS, `${c.shot}.mkv`)]) * FPS);
  if (c.from + c.frames > have) throw new Error(`${c.shot} has ${have} frames, the edit needs ${c.from + c.frames}`);
}
const inputs = cuts.flatMap(c => ['-hwaccel', 'cuda', '-i', join(SHOTS, `${c.shot}.mkv`)]);
const graph = cuts.map((c, i) => `[${i}:v]fps=60,scale=${W}:${H}:flags=lanczos,setsar=1,trim=start_frame=${c.from}:end_frame=${c.from + c.frames},setpts=PTS-STARTPTS[c${i}]`);
graph.push(`${cuts.map((_, i) => `[c${i}]`).join('')}concat=n=${cuts.length}:v=1,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709[v0]`);
execFileSync('ffmpeg', ['-y', '-v', 'error', ...inputs, '-filter_complex', graph.join(';'), '-map', '[v0]', '-frames:v', String(total), '-an', '-r', '60',
  '-c:v', 'h264_nvenc', '-preset', 'p7', '-tune', 'hq', '-rc', 'vbr', '-cq', ROUGH ? '26' : '16', '-b:v', '0', '-maxrate', '90M', '-bufsize', '180M', '-spatial-aq', '1', '-temporal-aq', '1', '-bf', '3', '-g', '120', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
  '-movflags', '+faststart', out], { stdio: 'inherit' });
// The cuts, for motionmaxxing's look.py: it reads <film>.events.json by itself.
writeFileSync(join(HERE, 'trailer.mp4.events.json'), JSON.stringify(cuts.slice(1).map(c => ({ t: c.a / FPS, frame: c.a, type: 'cut', label: c.shot })), null, 1) + '\n');
console.log(`${cuts.length} shots, ${total} frames, ${(total / FPS).toFixed(2)} s`);

// --- a labelled frame of every moment ---
const grabs = [...edit.sheet, total - 1], TW = 480, TH = 270, BAR = 30, COLS = 5, comp = [];
for (const [i, f] of grabs.entries()) {
  const left = (i % COLS) * (TW + 8), top = Math.floor(i / COLS) * (TH + BAR + 8), shot = cuts.findLast(c => c.a <= f).shot;
  const png = execFileSync('ffmpeg', ['-v', 'error', '-ss', String((f - 0.5) / FPS), '-i', out, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-'], { maxBuffer: 1 << 26 });
  comp.push({ input: await sharp(png).resize(TW, TH).toBuffer(), left, top: top + BAR });
  comp.push({ input: Buffer.from(`<svg width="${TW}" height="${BAR}"><text x="4" y="21" font-family="Arial" font-size="18" fill="#111">${(f / FPS).toFixed(2)} s  ${shot}</text></svg>`), left, top });
}
await sharp({ create: { width: COLS * (TW + 8) - 8, height: Math.ceil(grabs.length / COLS) * (TH + BAR + 8), channels: 3, background: '#fff' } }).composite(comp).png().toFile(join(HERE, ROUGH ? 'rough-sheet.png' : 'contact-sheet.png'));

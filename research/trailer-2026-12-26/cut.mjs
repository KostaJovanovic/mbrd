// Cuts the filmed shots to edit.json: trailer-silent.mp4, trailer-poster.png and contact-sheet.png.
//   node research/trailer-2026-12-26/cut.mjs        ROUGH=1 cuts the small shots to rough.mp4

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HERE, ROUGH, SHOTS, sharp } from './film.mjs';

const edit = JSON.parse(readFileSync(join(HERE, 'edit.json')));
const FPS = 60, frame = beats => Math.round(beats * 60 / edit.bpm * FPS), W = ROUGH ? 640 : 1920, H = W * 9 / 16;
const out = join(HERE, ROUGH ? 'rough.mp4' : 'trailer-silent.mp4');

// --- the cut ---
let beat = 0;
const cuts = edit.cuts.map(c => { const a = frame(beat); beat += c.beats; return { ...c, a, n: frame(beat) - a }; });
for (const c of cuts) {
  const have = Math.round(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', join(SHOTS, `${c.shot}.mkv`)]) * FPS);
  if (c.from + c.n > have) throw new Error(`${c.shot} has ${have} frames, the edit needs ${c.from + c.n}`); // a short shot pulls every later cut off the beat
}
const total = frame(beat), inputs = [], graph = [];
const files = [...new Set(cuts.map(c => c.shot))];
for (const f of files) inputs.push('-hwaccel', 'cuda', '-i', join(SHOTS, `${f}.mkv`));
for (const f of files) {
  const uses = cuts.filter(c => c.shot === f).length;
  graph.push(`[${files.indexOf(f)}:v]fps=60,scale=${W}:${H}:flags=lanczos,setsar=1,split=${uses}${cuts.map((c, i) => (c.shot === f ? `[s${i}]` : '')).join('')}`);
}
cuts.forEach((c, i) => graph.push(`[s${i}]trim=start_frame=${c.from}:end_frame=${c.from + c.n},setpts=PTS-STARTPTS[c${i}]`));
graph.push(`${cuts.map((_, i) => `[c${i}]`).join('')}concat=n=${cuts.length}:v=1[v0]`);
console.log(`${cuts.length} cuts, ${beat} beats, ${(total / FPS).toFixed(2)} s`);
execFileSync('ffmpeg', ['-y', '-v', 'error', ...inputs, '-filter_complex', graph.join(';'), '-map', '[v0]', '-frames:v', String(total), '-an', '-r', '60', '-threads', '6',
  '-c:v', 'h264_nvenc', '-preset', 'p7', '-tune', 'hq', '-rc', 'vbr', '-cq', ROUGH ? '26' : '16', '-b:v', '0', '-maxrate', '90M', '-bufsize', '180M', '-spatial-aq', '1', '-temporal-aq', '1', '-bf', '3', '-g', '120', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
  '-movflags', '+faststart', out], { stdio: 'inherit' });

// --- a labelled frame of every cut, late in it, and the poster ---
const grab = n => execFileSync('ffmpeg', ['-v', 'error', '-ss', String((n - 0.5) / FPS), '-i', out, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-'], { maxBuffer: 1 << 26 });
const TW = 480, TH = 270, BAR = 34, COLS = 5, comp = [];
for (const [i, c] of cuts.entries()) {
  const left = (i % COLS) * (TW + 8), top = Math.floor(i / COLS) * (TH + BAR + 8);
  comp.push({ input: await sharp(grab(c.a + Math.floor(c.n * 0.8))).resize(TW, TH).toBuffer(), left, top: top + BAR });
  comp.push({ input: Buffer.from(`<svg width="${TW}" height="${BAR}"><text x="4" y="24" font-family="Arial" font-size="20" fill="#111">${i + 1}. ${c.shot}  ${(c.a / FPS).toFixed(2)} s, ${(c.n / FPS).toFixed(2)} long</text></svg>`), left, top });
}
await sharp({ create: { width: COLS * (TW + 8) - 8, height: Math.ceil(cuts.length / COLS) * (TH + BAR + 8), channels: 3, background: '#fff' } }).composite(comp).png().toFile(join(HERE, ROUGH ? 'rough-sheet.png' : 'contact-sheet.png'));
if (!ROUGH) await sharp(grab(frame(edit.poster.beat))).png({ compressionLevel: 9 }).toFile(join(HERE, 'trailer-poster.png'));

// Download the trailer's two video clips from Wikimedia Commons (all public domain or CC0,
// recorded in clips.json) and cut a few seconds of each to a small WebM that seeks fast.
//   node research/trailer-2026-12-26/source/get-clips.mjs
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = dirname(fileURLToPath(import.meta.url)), DIR = join(HERE, 'clips');
mkdirSync(DIR, { recursive: true });
for (const c of JSON.parse(readFileSync(join(HERE, 'clips.json')))) {
  const src = join(DIR, `${c.name}.src.webm`), out = join(DIR, `${c.name}.webm`);
  if (!existsSync(src)) {
    const r = await fetch(c.file, { headers: { 'user-agent': 'trailer-research/1.0' } });
    if (!r.ok) throw new Error(`${c.name}: ${r.status}`);
    writeFileSync(src, Buffer.from(await r.arrayBuffer()));
  }
  if (c.sway) { if (!existsSync(out)) execFileSync('python', [join(HERE, 'sway.py'), src, out, String(c.from)]); }
  else if (!existsSync(out)) execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(c.from), '-t', '8', '-i', src, '-an', '-vf', c.filter,
    '-c:v', 'libvpx', '-b:v', '6M', '-g', '4', '-deadline', 'good', '-cpu-used', '5', '-threads', '4', out]);
  console.log(c.name);
}

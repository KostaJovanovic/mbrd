// Remakes the whole trailer: pictures and clips, demo boards, every shot, the end card, the cut.
//   node research/trailer-2026-12-26/make.mjs          everything (needs desktop/node_modules, ffmpeg, an NVIDIA card)
//   node research/trailer-2026-12-26/make.mjs cut      from that step on: photos clips titles boards shots end cut sound
// To move a shot or change the words, change edit.json and run "make.mjs titles".

import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const STEPS = { photos: 'source/get-photos.mjs', clips: 'source/get-clips.mjs', titles: 'titles.mjs', boards: 'scenes.mjs', shots: 'shots.mjs', end: 'endcard.mjs', cut: 'cut.mjs', sound: 'sound.py' };
const names = Object.keys(STEPS), first = process.argv[2] ?? names[0];
if (!STEPS[first]) throw new Error(`No step called ${first}. There is ${names.join(', ')}.`);
for (const name of names.slice(names.indexOf(first))) {
  console.log(`--- ${name}`);
  const { status } = spawnSync(STEPS[name].endsWith('.py') ? 'python' : process.execPath, [join(import.meta.dirname, STEPS[name])], { stdio: 'inherit' });
  if (status) process.exit(status);
}

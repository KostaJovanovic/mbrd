// The hardware rewrite (desktop/ffmpeg-accel.ts) on a list shaped like the one
// native/ffmpeg.ts builds. The probe and the software retry need Electron and
// ffmpeg, and are checked by hand.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { FAMILIES, accelerate } from '../desktop/ffmpeg-accel.ts';

const family = vendor => FAMILIES.find(f => f.vendor === vendor);

/** transcode()'s shape: a scale filter, libx264 at a named preset, a bitrate. */
const TRANSCODE = [
  '-hide_banner', '-loglevel', 'error', '-i', 'pipe:0',
  '-vf', "scale='min(1600,iw)':-2:flags=lanczos",
  '-c:v', 'libx264', '-preset', 'medium', '-b:v', '2000000', '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', '-b:a', '128k', '-f', 'mp4', 'pipe:1',
];

test('NVENC takes the encode, the preset in its own terms, and the bitrate as it was', () => {
  const { args, changed, note } = accelerate(TRANSCODE, family('nvidia'));
  assert.equal(changed, true);
  assert.equal(args[args.indexOf('-c:v') + 1], 'h264_nvenc');
  assert.equal(args[args.indexOf('-preset') + 1], 'p4');
  assert.equal(args[args.indexOf('-b:v') + 1], '2000000');
  assert.equal(note, 'NVIDIA NVENC h264_nvenc');
});

test('a family with no presets loses the preset rather than getting a wrong one', () => {
  const { args } = accelerate(TRANSCODE, family('apple'));
  assert.equal(args[args.indexOf('-c:v') + 1], 'h264_videotoolbox');
  assert.equal(args.includes('-preset'), false);
});

test('nothing changes with no family, a stream copy or another codec', () => {
  for (const [list, fam] of [
    [TRANSCODE, null],
    [['-i', 'a', '-c:v', 'copy', 'b'], family('nvidia')],
    [['-i', 'a', '-c:v', 'libx265', 'b'], family('nvidia')],
    [['-i', 'a', 'b'], family('nvidia')],
  ]) {
    const out = accelerate(list, fam);
    assert.equal(out.changed, false);
    assert.deepEqual(out.args, list);
  }
});

test('the list it was given comes back untouched', () => {
  const copy = [...TRANSCODE];
  accelerate(TRANSCODE, family('intel'));
  assert.deepEqual(TRANSCODE, copy);
});

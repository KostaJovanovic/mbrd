// The zoom fade on the paper grain.
//
// The band exists because grain that scales with the board runs out of
// room zooming out: by 30% the tile is 154px and a fleck is a third of a
// pixel, so the texture becomes a flat grey film. See canvas/grain.ts.
//
// Worth a test since the failure is quiet - both ends of the band look
// correct alone, and only the middle breaks, reached only while pinching.

import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { FADE_FULL, FADE_GONE, fadeFor } from '../web/assets/js/canvas/grain.ts';
import { appCss } from './helpers.js';

test('the band is a fade out, not a fade in', () => {
  assert.ok(FADE_GONE < FADE_FULL, 'gone must be the lower zoom of the two');
});

test('full strength at and above the top of the band', () => {
  assert.equal(fadeFor(FADE_FULL), 1);
  assert.equal(fadeFor(0.5), 1);
  assert.equal(fadeFor(1), 1);
  assert.equal(fadeFor(8), 1);
});

test('gone at and below the bottom of the band', () => {
  assert.equal(fadeFor(FADE_GONE), 0);
  assert.equal(fadeFor(0.2), 0);
  assert.equal(fadeFor(0.01), 0);
});

test('the middle of the band is half', () => {
  // Within a rounding, not exactly - the midpoint of two decimal fractions
  // isn't representable.
  assert.ok(Math.abs(fadeFor((FADE_FULL + FADE_GONE) / 2) - 0.5) < 1e-9);
});

test('a quarter of the way up the band is a quarter of the strength', () => {
  const at = FADE_GONE + (FADE_FULL - FADE_GONE) * 0.25;
  assert.ok(Math.abs(fadeFor(at) - 0.25) < 1e-9, `got ${fadeFor(at)}`);
});

test('it never leaves 0..1, and never doubles back', () => {
  // Monotonic matters as much as the endpoints - a fade rising anywhere
  // reads as the grain flickering back during a pinch.
  let prev = -1;
  for (let z = 0.01; z <= 2; z += 0.005) {
    const f = fadeFor(z);
    assert.ok(f >= 0 && f <= 1, `fadeFor(${z}) = ${f} is outside 0..1`);
    assert.ok(f >= prev, `fadeFor is not monotonic at ${z}`);
    prev = f;
  }
});

test('a nonsense zoom does not produce a nonsense opacity', () => {
  // paintGrain guards tile > 0 before this, but the arithmetic shouldn't be
  // what decides whether that guard was enough.
  assert.equal(fadeFor(0), 0);
  assert.equal(fadeFor(-1), 0);
});

test('everything wearing the stock fades on one band, and nothing writes it on the root', async () => {
  // #grain and a fence's face both follow the band. A custom property written on
  // the root restyles the whole page each frame, so the surface gets it directly
  // and a fence works it out from --iz.
  const src = await readFile(new URL('../web/assets/js/canvas/grain.ts', import.meta.url), 'utf8');
  assert.match(src, /surface\.style\.setProperty\('--grain-fade', f\)/);
  assert.doesNotMatch(src, /documentElement\.style\.setProperty/);
  assert.match(src, /surface\.style\.setProperty\('--grain-tile', size\)/);
  assert.match(src, /surface\.style\.setProperty\('--grain-pos', pos\)/);

  const css = appCss();
  // The fence's copy of the band, in CSS: gone at FADE_GONE and full at
  // FADE_FULL, as 1/--iz is the zoom.
  const band = /--grain-fade:\s*clamp\(0, \(1 \/ var\(--iz, 1\) - ([\d.]+)\) \* ([\d.]+), 1\);/.exec(
    css.slice(css.indexOf('.fence-card::after')));
  assert.ok(band, 'a fence no longer works its fade out from --iz');
  assert.equal(Number(band[1]), FADE_GONE, 'the fence fades from a different zoom than the board');
  assert.ok(Math.abs(Number(band[2]) - 1 / (FADE_FULL - FADE_GONE)) < 1e-9,
    'the fence fades over a different band than the board');
  // --grain on both surfaces: omit it from either and Harsh grows a texture it
  // was meant to refuse.
  assert.match(css, /#grain[^}]*opacity:[^;]*var\(--grain\) \* var\(--grain-fade, 1\)\);/s);
  const face = css.slice(css.indexOf('.fence-card::after'));
  assert.match(face.slice(0, face.indexOf('}')),
    /opacity:\s*calc\(var\(--grain\) \* var\(--grain-fade, 1\)\);/);
});

test('a fence is cloth at the softish end of the axis and nowhere else', () => {
  const css = appCss();
  // The face is the fallback, so a fence's own colour (R24) wins at every level.
  assert.match(css, /\.item\[data-type="fence"\] \{ background: var\(--fence-tint, var\(--fence\)\); \}/);
  // Weave and stitching are switched on by the tier alone.
  assert.match(css, /\n\.fence-card::after \{\s*content: none;/);
  assert.match(css, /:root\[data-whimsy="0"\] \.fence-card::after \{ content: ''; \}/);
  assert.doesNotMatch(css, /\n\.fence-card::before/);
  assert.match(css, /:root\[data-whimsy="0"\] \.fence-card::before \{\s*content: '';/);
});

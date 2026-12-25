// Palette legibility: every hue must clear its contrast floor, and everything
// the extractor emits must survive the token filter.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  contrast, extractPalette, hex, huesOf, neutralPalette, oklch, paletteFor, paletteFromAccent,
  PALETTE_TOKENS, samplePixels, MAX_SOURCES, ALL_SOURCES_MAX,
} from '../web/assets/js/ui/pigments.ts';
// Direct import: maxChroma is not re-exported by pigments.ts.
import { maxChroma } from '../web/assets/js/color.ts';
import { TOKENS } from '../web/assets/js/ui/look.ts';
import { safeVars } from '../web/assets/js/ui/look.ts';

/** `n` pixels of one colour, as the RGBA a canvas would hand back. */
function block(hexColour, n = 400) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hexColour.slice(i, i + 2), 16));
  const px = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) { px[i * 4] = r; px[i * 4 + 1] = g; px[i * 4 + 2] = b; px[i * 4 + 3] = 255; }
  return px;
}

const apart = (a, b) => { const d = Math.abs(a - b) % 360; return Math.min(d, 360 - d); };

// --- Colour ---

test('sRGB survives a round trip through OKLCh', () => {
  // All in-gamut sRGB: must round-trip exactly (within 1 step).
  for (const c of ['#000000', '#ffffff', '#c25c2b', '#1f7a72', '#7d8f3c',
                   '#b4574f', '#372a1d', '#fbf8f1', '#0000ff', '#ffff00']) {
    const { L, C, h } = oklch(...[1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)));
    const back = hex(L, C, h);
    const off = [1, 3, 5].map(i =>
      Math.abs(parseInt(c.slice(i, i + 2), 16) - parseInt(back.slice(i, i + 2), 16)));
    assert.ok(Math.max(...off) <= 1, `${c} came back as ${back}`);
  }
});

test('contrast agrees with the values everybody knows', () => {
  assert.equal(+contrast('#ffffff', '#000000').toFixed(2), 21);
  assert.equal(+contrast('#777777', '#777777').toFixed(2), 1);
  // AA boundary pair: catches a subtly wrong luminance formula.
  assert.ok(Math.abs(contrast('#767676', '#ffffff') - 4.54) < 0.02);
});

test('a hue too vivid for sRGB loses chroma, not hue or lightness', () => {
  // L 0.6, C 0.4 is out of sRGB. Gamut clip must preserve L and h.
  for (let h = 0; h < 360; h += 30) {
    const got = oklch(...[1, 3, 5].map(i => parseInt(hex(0.6, 0.4, h).slice(i, i + 2), 16)));
    assert.ok(Math.abs(got.L - 0.6) < 0.02, `hue ${h} came back at L ${got.L}`);
    assert.ok(apart(got.h, h) < 3, `hue ${h} came back as ${got.h}`);
  }
});

// --- The vote ---

test('a solid colour votes for its own hue', () => {
  for (const c of ['#c25c2b', '#1f7a72', '#7d8f3c', '#b4574f', '#4050c0']) {
    const want = oklch(...[1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16))).h;
    const [got] = huesOf([block(c)]);
    assert.ok(got != null && apart(got, want) < 8, `${c}: wanted ~${want}, got ${got}`);
  }
});

test('greys and near-blacks and near-whites do not vote', () => {
  assert.deepEqual(huesOf([block('#808080'), block('#3a3a3a'), block('#f2f2f2')]), []);
  // Black/white: outside lightness window, separate branch.
  assert.deepEqual(huesOf([block('#000000'), block('#ffffff')]), []);
});

test('transparent pixels do not vote', () => {
  const px = block('#c25c2b');
  for (let i = 0; i < px.length; i += 4) px[i + 3] = 0;
  assert.deepEqual(huesOf([px]), []);
});

test('two distinct colours give two hues, and near neighbours give one', () => {
  const two = huesOf([block('#1f7a72'), block('#c25c2b')]);
  assert.equal(two.length, 2, `got ${two}`);
  assert.ok(apart(two[0], two[1]) >= 40);

  // Near-neighbours merge: two greens a few degrees apart are one slot.
  const one = huesOf([block('#7d8f3c'), block('#849439')]);
  assert.equal(one.length, 1, `got ${one}`);
});

test('never more than three hues, however many colours are in the picture', () => {
  const many = ['#c25c2b', '#1f7a72', '#7d8f3c', '#4050c0', '#b03a8a', '#d8c020'];
  const hues = huesOf(many.map(c => block(c)));
  // Both ends: zero hues from six coloured pictures is equally wrong.
  assert.ok(hues.length >= 1, 'six coloured pictures produced no hue at all');
  assert.ok(hues.length <= 3, `got ${hues.length}: ${hues}`);
});

test('a grey screenshot with one stray coloured pixel does not vote', () => {
  const grey = block('#3a3a3a', 2303);
  const stray = new Uint8ClampedArray(grey.length + 4);
  stray.set(grey);
  stray.set([0x87, 0x7e, 0x33, 255], grey.length);
  assert.deepEqual(huesOf([stray]), [], `one pixel voted: ${huesOf([stray])}`);

  // Rose/magenta pictures should outvote the stray pixel.
  const real = huesOf([stray, block('#b0417f', 2304), block('#c25c4a', 2304)]);
  assert.ok(real.length > 0, 'two strongly coloured pictures produced no hue');
  assert.ok(real.every(h => apart(h, 102) > 30), `the stray hue survived: ${real}`);
});

test('a small vivid thing outvotes a large washed-out one', () => {
  // Grey street, red door: vivid pixels outvote grey ones.
  const hues = huesOf([block('#b9b2a8', 4000), block('#d81e2c', 200)]);
  const red = oklch(0xd8, 0x1e, 0x2c).h;
  assert.ok(hues.length && apart(hues[0], red) < 12, `got ${hues}`);
});

// --- The palette ---

test('every hue on the wheel produces a legible palette', () => {
  // Fine step catches yellows and cyans where gamut runs out early.
  for (let h = 0; h < 360; h += 3) {
    const v = paletteFor([h]);
    const paper = v['--paper'];
    assert.ok(contrast(v['--ink'], paper) >= 7,
      `hue ${h}: ink on paper is ${contrast(v['--ink'], paper).toFixed(2)}`);
    assert.ok(contrast(v['--ink-2'], paper) >= 4.5,
      `hue ${h}: ink-2 on paper is ${contrast(v['--ink-2'], paper).toFixed(2)}`);
    assert.ok(contrast(v['--accent'], v['--accent-fg']) >= 4.5,
      `hue ${h}: accent-fg on accent is ${contrast(v['--accent'], v['--accent-fg']).toFixed(2)}`);
  }
});

const hueOf = c => oklch(...[1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16))).h;
const near = (a, b, tol = 10) => apart(a, b) < tol;

test('every colour in the palette is a colour the pictures contain', () => {
  // A hue no picture holds may not appear.
  for (const hues of [[40, 200], [200, 260], [0, 170, 200], [95, 300, 20]]) {
    const v = paletteFor(hues);
    for (const key of ['--accent', '--accent-deep', '--paper', '--ink']) {
      assert.ok(hues.some(h => apart(hueOf(v[key]), h) < 12),
        `${key} came out at ${hueOf(v[key]).toFixed(0)}, which is in none of ${hues}`);
    }
  }
});

test('with nothing to weigh, the accent is the hue furthest from the sheet', () => {
  // Bare angles carry no standing, so distance decides alone.
  const two = paletteFor([200, 40]);
  assert.ok(near(hueOf(two['--accent']), 40), `--accent is ${hueOf(two['--accent'])}`);

  const three = paletteFor([200, 260, 20]);
  assert.ok(near(hueOf(three['--accent']), 20), `--accent is ${hueOf(three['--accent'])}`);
  assert.ok(near(hueOf(three['--leafy']), 260), `--leafy is ${hueOf(three['--leafy'])}`);
});

test('a wisp of sky does not take the accent from a colour of the board', () => {
  // Measured standings: warm sheet, strong green, a trace of blue haze that
  // must not win on distance alone.
  const board = [
    { h: 62.5, standing: 0.240 },
    { h: 247.5, standing: 0.017 },
    { h: 132.5, standing: 0.227 },
  ];
  const v = paletteFor(board);
  assert.ok(near(hueOf(v['--accent']), 132.5), `--accent is ${hueOf(v['--accent'])}`);
  // The blue takes the ornament, not the button.
  assert.ok(near(hueOf(v['--leafy']), 247.5), `--leafy is ${hueOf(v['--leafy'])}`);
});

test('facing the sheet is worth a near-tie and never worth a rout', () => {
  // Near-equal standing: the further hue wins.
  const tie = paletteFor([
    { h: 62, standing: 0.30 },
    { h: 100, standing: 0.20 },
    { h: 240, standing: 0.18 },
  ]);
  assert.ok(near(hueOf(tie['--accent']), 240), `--accent is ${hueOf(tie['--accent'])}`);

  // Ten times the standing is never overtaken: FACING_BONUS tops out at double.
  const rout = paletteFor([
    { h: 62, standing: 0.30 },
    { h: 100, standing: 0.20 },
    { h: 240, standing: 0.02 },
  ]);
  assert.ok(near(hueOf(rout['--accent']), 100), `--accent is ${hueOf(rout['--accent'])}`);
});

test('a board of one colour gets a palette in one colour', () => {
  // No second hue is invented.
  const one = paletteFor([200]);
  assert.ok(near(hueOf(one['--accent']), 200), `--accent is ${hueOf(one['--accent'])}`);
  assert.ok(near(hueOf(one['--paper']), 200, 12), `--paper is ${hueOf(one['--paper'])}`);
  // But --leafy, the wash, is turned away from the accent.
  assert.ok(apart(hueOf(one['--leafy']), 200) > 45, `--leafy is ${hueOf(one['--leafy'])}`);
});

test('two voices too close to tell apart by hue are told apart by lightness', () => {
  // 30 degrees apart is not two colours to the eye.
  const crowded = paletteFor([0, 170, 200]);
  const roomy = paletteFor([0, 170, 30]);
  assert.ok(oklch(...[1, 3, 5].map(i => parseInt(crowded['--leafy'].slice(i, i + 2), 16))).L
    < oklch(...[1, 3, 5].map(i => parseInt(roomy['--leafy'].slice(i, i + 2), 16))).L - 0.05,
    'the crowded pair was left at the same lightness');
});

// --- The pictures' vividness and key ---

const chromaOf = c => oklch(...[1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16))).C;
const lightOf = c => oklch(...[1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16))).L;

test('vivid pictures make a stronger palette than muted ones', () => {
  const muted = paletteFor([200], { vivid: 0.03, key: 0.62 });
  const plain = paletteFor([200], { vivid: 0.065, key: 0.62 });
  const loud = paletteFor([200], { vivid: 0.18, key: 0.62 });
  // Measured on paper: sRGB clips the accent's chroma before the dial runs out.
  assert.ok(chromaOf(muted['--paper']) < chromaOf(plain['--paper']));
  assert.ok(chromaOf(plain['--paper']) < chromaOf(loud['--paper']));
  // The sheet stays near neutral, but never plain white.
  assert.ok(chromaOf(loud['--paper']) <= 0.020, `${chromaOf(loud['--paper'])}`);
  assert.ok(chromaOf(muted['--paper']) >= 0.004, `${chromaOf(muted['--paper'])}`);
  // The reference photograph leaves the tables exactly as measured.
  assert.ok(Math.abs(chromaOf(plain['--paper']) - chromaOf(paletteFor([200])['--paper'])) < 0.001);
});

test('dark pictures make a deeper sheet, and it is still a sheet', () => {
  const night = paletteFor([200], { vivid: 0.085, key: 0.28 });
  const plain = paletteFor([200], { vivid: 0.085, key: 0.62 });
  const beach = paletteFor([200], { vivid: 0.085, key: 0.88 });
  assert.ok(lightOf(night['--paper']) < lightOf(plain['--paper']) - 0.02);
  assert.ok(lightOf(beach['--paper']) > lightOf(plain['--paper']));
  // A deeper sheet, never a dark palette.
  assert.ok(lightOf(night['--paper']) > 0.85, `paper went to ${lightOf(night['--paper'])}`);
  assert.ok(lightOf(beach['--paper']) < 1);
});

test('the plain end of the axis gets a white sheet whatever the pictures said', () => {
  // Harsh overrules the pictures about the sheet.
  for (const traits of [{ vivid: 0.2, key: 0.2 }, { vivid: 0.03, key: 0.9 }]) {
    const scrapbook = paletteFor([30], traits);
    const drawing = paletteFor([30], { ...traits, tier: 2 });
    assert.ok(lightOf(drawing['--paper']) > 0.98,
      `paper stayed at ${lightOf(drawing['--paper']).toFixed(3)}`);
    assert.ok(chromaOf(drawing['--paper']) < chromaOf(scrapbook['--paper']),
      'the plain sheet kept all of its tint');
    // Still this board's white, not the browser's.
    assert.ok(chromaOf(drawing['--paper']) > 0.002, 'the plain sheet lost all its tint');
    // Hue only: repair against the whiter sheet may move lightness.
    assert.ok(near(hueOf(drawing['--accent']), hueOf(scrapbook['--accent'])),
      `accent moved from ${hueOf(scrapbook['--accent'])} to ${hueOf(drawing['--accent'])}`);
  }
  // A hand-picked colour is subject to the axis too, and is still kept exactly.
  const picked = paletteFromAccent('#c2410c', { tier: 2 });
  assert.equal(picked['--accent'], '#c2410c');
  assert.ok(lightOf(picked['--paper']) > 0.98, `paper is ${lightOf(picked['--paper'])}`);
});

test('the ends dress the pigments and the middle stands', () => {
  // Softish goes toward chalk, Harsh to the gamut wall, the middle is the
  // tables. h 145: a blue-cyan clips to the same hex at bold and middle.
  const middle = paletteFor([145]);
  const bold = paletteFor([145], { tier: 2 });
  const soft = paletteFor([145], { tier: 0 });

  assert.ok(chromaOf(bold['--accent']) > chromaOf(middle['--accent']),
    `bold ${chromaOf(bold['--accent']).toFixed(3)} vs middle ${chromaOf(middle['--accent']).toFixed(3)}`);
  assert.ok(lightOf(soft['--accent']) > lightOf(middle['--accent']),
    `soft ${lightOf(soft['--accent']).toFixed(3)} vs middle ${lightOf(middle['--accent']).toFixed(3)}`);
  assert.ok(chromaOf(soft['--accent']) < chromaOf(middle['--accent']),
    'the pastel accent kept its chroma');

  // Tier 1 equals no tier, token for token: the middle look must not move.
  assert.deepEqual(paletteFor([145], { tier: 1 }), middle);
  assert.deepEqual(paletteFor([145], { vivid: 0.2, key: 0.4, tier: 1 }),
    paletteFor([145], { vivid: 0.2, key: 0.4 }));
});

test('the plain end is never a no-op, because it moves lightness', () => {
  // The presets already sit at the gamut wall, so asking for more chroma at the
  // same lightness changes nothing.
  for (let h = 0; h < 360; h += 5) {
    const bold = paletteFor([h], { tier: 2 })['--accent'];
    const middle = paletteFor([h])['--accent'];
    assert.notEqual(bold, middle, `hue ${h} renders identically at both tiers`);
    assert.ok(chromaOf(bold) >= chromaOf(middle),
      `hue ${h} came out less coloured than the middle`);
    // Bold is always on the wall.
    const wall = maxChroma(lightOf(bold), hueOf(bold), 0.40);
    assert.ok(chromaOf(bold) > wall * 0.99,
      `hue ${h}: accent is at ${chromaOf(bold).toFixed(3)} where the wall is ${wall.toFixed(3)}`);
  }
  // Lightness is per hue: chartreuse peaks pale, violet dark.
  assert.equal(lightOf(paletteFor([300], { tier: 2 })['--accent']).toFixed(2), '0.55');
  assert.equal(lightOf(paletteFor([130], { tier: 2 })['--accent']).toFixed(2), '0.90');
});

test('the plain end accent can be read where it is text and stays acid where it is a fill', () => {
  // Two tokens: olive and teal cusp near L 0.9, fine as a fill, unreadable as
  // text. 3:1 is the bar for the text form.
  for (const vivid of [0.02, 0.085, 0.3]) {
    for (let h = 0; h < 360; h += 5) {
      const v = paletteFor([h, (h + 150) % 360], { tier: 2, vivid, key: 0.62 });
      assert.ok(contrast(v['--accent-text'], v['--paper']) >= 3,
        `hue ${h} at vivid ${vivid}: the text form is ${contrast(v['--accent-text'], v['--paper']).toFixed(2)} on its own sheet`);
      // The fill is never darker than the text form.
      assert.ok(lightOf(v['--accent']) >= lightOf(v['--accent-text']) - 0.001,
        `hue ${h}: the fill was darkened to ${lightOf(v['--accent']).toFixed(2)}`);
    }
  }
});

test('the two accent forms are one colour at every other tier', () => {
  // Written out at every tier: applying a look only adds tokens, so a Harsh
  // value would otherwise stay inline.
  for (const tier of [0, 1, undefined]) {
    for (let h = 0; h < 360; h += 15) {
      const v = paletteFor([h, (h + 150) % 360], tier === undefined ? null : { tier });
      assert.equal(v['--accent-text'], v['--accent'], `tier ${tier}, hue ${h}`);
    }
  }
  assert.equal(paletteFromAccent('#3355ff')['--accent-text'], '#3355ff');
});

test('the plain end sends its light register to the role that can hold it', () => {
  // --accent-warm is a wash and tint, never text, so it stays light.
  for (let h = 0; h < 360; h += 15) {
    const v = paletteFor([h, (h + 150) % 360], { tier: 2 });
    assert.ok(lightOf(v['--accent-text']) < 0.75,
      `hue ${h}: the text form stayed light at ${lightOf(v['--accent-text']).toFixed(2)}`);
    assert.ok(lightOf(v['--accent-warm']) > lightOf(v['--accent-text']),
      `hue ${h}: the wash is not above the text form`);
  }
});

test('the plain end leads with the colour the board is actually made of', () => {
  // Harsh prints the sheet near-white, so the winning hue would vanish if it
  // took the sheet: at this tier alone it takes the accent.
  const board = [{ h: 262, standing: 5, tone: null }, { h: 127, standing: 1, tone: null }];
  const v = paletteFor(board, { tier: 2 });
  assert.ok(apart(hueOf(v['--accent']), 262) < 6,
    `the accent went to ${hueOf(v['--accent']).toFixed(0)}, not to the board's own blue`);

  // The counter-colour turns at most 25 degrees towards the accent's
  // complement (127 to 102); the slack is hex rounding.
  const second = hueOf(v['--leafy']);
  assert.ok(apart(second, 102) < 3,
    `the second voice landed at ${second.toFixed(0)} rather than at the bounded turn`);
  assert.ok(lightOf(v['--leafy']) > lightOf(v['--accent']),
    'the second voice is not in the register the accent gave up');

  // A third hue, if the board has one, moves to the wash rather than vanishing.
  const three = paletteFor([...board, { h: 30, standing: 0.8, tone: null }], { tier: 2 });
  assert.ok(apart(hueOf(three['--accent-warm']), 30) < 6,
    `the third hue went to ${hueOf(three['--accent-warm']).toFixed(0)} instead of the wash`);

  // The middle keeps rolesFor(). Measured on the accent: the sheet's hue is too
  // faint to survive hex.
  const mid = paletteFor(board);
  assert.ok(apart(hueOf(mid['--accent']), 127) < 6, 'the middle stopped using the counter-colour');

  // One hue is left alone.
  const one = paletteFor([200], { tier: 2 });
  assert.ok(apart(hueOf(one['--accent']), 200) < 6, 'a one-hue board had its only hue moved');
});

test('the soft end writes in a coloured ink, not a black one', () => {
  // The soft ink is a deep version of the sheet's hue.
  for (let h = 0; h < 360; h += 15) {
    const soft = paletteFor([h], { tier: 0 }), middle = paletteFor([h]);
    assert.ok(chromaOf(soft['--ink']) > 0.045,
      `hue ${h}: the soft ink is at chroma ${chromaOf(soft['--ink']).toFixed(3)}, which reads as black`);
    assert.ok(chromaOf(soft['--ink']) > chromaOf(middle['--ink']) * 1.8,
      `hue ${h}: the soft ink is barely more coloured than the middle's`);
    // And still legible (the repair pass).
    assert.ok(contrast(soft['--ink'], soft['--paper']) >= 7,
      `hue ${h}: ink is ${contrast(soft['--ink'], soft['--paper']).toFixed(2)} on its own paper`);
  }
});

test('a picked colour is the accent at every tier', () => {
  // The axis dresses derived colours, never a chosen one.
  for (const tier of [0, 1, 2]) {
    assert.equal(paletteFromAccent('#3355ff', { tier })['--accent'], '#3355ff',
      `tier ${tier} moved the picked colour`);
  }
});

test('a pastel accent stays pastel and takes the ink as its label', () => {
  // No darkening loop here, or the pastel is lost: the ink is the label.
  for (const h of [30, 145, 260]) {
    const soft = paletteFor([h], { tier: 0 });
    assert.equal(soft['--accent-fg'], soft['--ink'],
      `hue ${h} did not take the ink as its label`);
    assert.ok(lightOf(soft['--accent']) > 0.7,
      `hue ${h}: the accent was darkened to ${lightOf(soft['--accent']).toFixed(3)}`);
    assert.ok(contrast(soft['--accent'], soft['--accent-fg']) >= 4.5,
      `hue ${h}: the label is ${contrast(soft['--accent'], soft['--accent-fg']).toFixed(2)}`);
  }
});

test('every hue stays legible however the pictures bend the tables', () => {
  // The floors must hold at the corners of the dials.
  for (const vivid of [0.02, 0.085, 0.3]) {
    for (const key of [0.15, 0.62, 0.95]) {
      for (let h = 0; h < 360; h += 15) {
        const v = paletteFor([h], { vivid, key });
        const paper = v['--paper'];
        assert.ok(contrast(v['--ink'], paper) >= 7,
          `hue ${h} at vivid ${vivid} key ${key}: ink is ${contrast(v['--ink'], paper).toFixed(2)}`);
        assert.ok(contrast(v['--ink-2'], paper) >= 4.5,
          `hue ${h} at vivid ${vivid} key ${key}: ink-2 is ${contrast(v['--ink-2'], paper).toFixed(2)}`);
        assert.ok(contrast(v['--accent'], v['--accent-fg']) >= 4.5,
          `hue ${h} at vivid ${vivid} key ${key}: label is ${contrast(v['--accent'], v['--accent-fg']).toFixed(2)}`);
      }
    }
  }
});

/** A picture that is mostly grey, with a speck of one colour in it. */
function speck(hexColour, of = 400, k = 12) {
  const px = block('#808080', of);
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hexColour.slice(i, i + 2), 16));
  for (let i = 0; i < k; i++) { px[i * 4] = r; px[i * 4 + 1] = g; px[i * 4 + 2] = b; }
  return px;
}

test('the hue that would win the accent is never cut before it is asked', () => {
  // The shortlist is cut by standing, not vote height: specks in several
  // pictures must not prune the one solid blue.
  const chunks = [
    ...Array.from({ length: 3 }, () => block(hex(0.55, 0.12, 30))),
    ...Array.from({ length: 2 }, () => speck(hex(0.60, 0.12, 90))),
    ...Array.from({ length: 2 }, () => speck(hex(0.60, 0.12, 150))),
    block(hex(0.50, 0.20, 260)),
  ];
  const v = extractPalette(chunks);
  assert.ok(near(hueOf(v['--paper']), 30, 15),
    `the sheet should still be the hue most pictures hold, was ${hueOf(v['--paper']).toFixed(0)}`);
  assert.ok(near(hueOf(v['--accent']), 260, 15),
    `the accent should be the board's other real colour, was ${hueOf(v['--accent']).toFixed(0)}`);
});

test('a speck of a colour is still not a candidate at all', () => {
  // MIN_SHARE stays a floor on the vote: one saturated scrap is no candidate.
  const chunks = [
    ...Array.from({ length: 6 }, () => block(hex(0.55, 0.12, 30))),
    speck(hex(0.55, 0.30, 200), 400, 3),
  ];
  const v = extractPalette(chunks);
  assert.ok(!near(hueOf(v['--accent']), 200, 25),
    `a scrap of cyan took the accent at ${hueOf(v['--accent']).toFixed(0)}`);
});

// --- Measured lightness and chroma, held inside a pigment's band ---

/** A picture that is one colour, given in OKLCh - so a test can name a tone. */
const tone = (L, C, h, n = 400) => block(hex(L, C, h), n);

test('two boards of the same hue come out as different colours', () => {
  const neon = extractPalette([tone(0.50, 0.24, 263)]);
  const dusty = extractPalette([tone(0.55, 0.06, 263)]);
  assert.ok(apart(hueOf(neon['--accent']), hueOf(dusty['--accent'])) < 12,
    'the hue is the same in both, which is the point of the comparison');
  assert.ok(chromaOf(neon['--accent']) > chromaOf(dusty['--accent']) + 0.1,
    `neon ${chromaOf(neon['--accent']).toFixed(3)} vs dusty ${chromaOf(dusty['--accent']).toFixed(3)}`);
  assert.notEqual(neon['--accent'], dusty['--accent']);
});

test('the accent carries the lightness and chroma the pictures had', () => {
  // Inside the band the measured colour is the accent.
  for (const [L, C, h] of [[0.48, 0.09, 33], [0.55, 0.06, 263]]) {
    const v = extractPalette([tone(L, C, h)]);
    assert.ok(Math.abs(lightOf(v['--accent']) - L) < 0.03,
      `L ${lightOf(v['--accent']).toFixed(3)} for a picture at ${L}`);
    assert.ok(Math.abs(chromaOf(v['--accent']) - C) < 0.02,
      `C ${chromaOf(v['--accent']).toFixed(3)} for a picture at ${C}`);
  }
});

test('the contrast floor may darken a measured accent, and only darken it', () => {
  // repair() may lower L for the label, never C.
  const v = extractPalette([tone(0.62, 0.13, 150)]);
  assert.ok(lightOf(v['--accent']) < 0.62, 'the floor pulled it down');
  assert.ok(contrast(v['--accent'], v['--accent-fg']) >= 4.5, 'and pulled it far enough');
  assert.ok(Math.abs(chromaOf(v['--accent']) - 0.13) < 0.02,
    `chroma should survive the repair, was ${chromaOf(v['--accent']).toFixed(3)}`);
  // Never brightened.
  const dark = extractPalette([tone(0.40, 0.10, 150)]);
  assert.ok(lightOf(dark['--accent']) <= 0.43, `was ${lightOf(dark['--accent']).toFixed(3)}`);
});

test('a pigment stays a pigment however faint or extreme the pictures', () => {
  const faint = extractPalette([tone(0.55, 0.05, 200)]);
  assert.ok(chromaOf(faint['--accent']) >= 0.045,
    `a near-grey board gave ${chromaOf(faint['--accent']).toFixed(3)}`);
  const pale = extractPalette([tone(0.92, 0.06, 90)]);
  assert.ok(lightOf(pale['--accent']) <= 0.80,
    `a chalk board gave a button at ${lightOf(pale['--accent']).toFixed(3)}`);
  const gloom = extractPalette([tone(0.15, 0.08, 300)]);
  assert.ok(lightOf(gloom['--accent']) >= 0.33,
    `a night board gave a button at ${lightOf(gloom['--accent']).toFixed(3)}`);
});

test('every measured colour still produces a legible palette', () => {
  // Contrast floors at the corners of measured L and C.
  for (const L of [0.2, 0.5, 0.9]) {
    for (const C of [0.05, 0.12, 0.3]) {
      for (let h = 0; h < 360; h += 15) {
        const v = extractPalette([tone(L, C, h)]);
        assert.ok(v, `no palette at all for L ${L} C ${C} hue ${h}`);
        const paper = v['--paper'];
        assert.ok(contrast(v['--ink'], paper) >= 7,
          `L ${L} C ${C} hue ${h}: ink is ${contrast(v['--ink'], paper).toFixed(2)}`);
        assert.ok(contrast(v['--ink-2'], paper) >= 4.5,
          `L ${L} C ${C} hue ${h}: ink-2 is ${contrast(v['--ink-2'], paper).toFixed(2)}`);
        assert.ok(contrast(v['--accent'], v['--accent-fg']) >= 4.5,
          `L ${L} C ${C} hue ${h}: label is ${contrast(v['--accent'], v['--accent-fg']).toFixed(2)}`);
      }
    }
  }
});

test('the deep accent stays the accent, darker', () => {
  for (const [L, C, h] of [[0.50, 0.24, 263], [0.48, 0.09, 33], [0.62, 0.13, 150]]) {
    const v = extractPalette([tone(L, C, h)]);
    assert.ok(apart(hueOf(v['--accent-deep']), hueOf(v['--accent'])) < 12,
      'the deep is the same hue');
    assert.ok(lightOf(v['--accent-deep']) < lightOf(v['--accent']),
      'and it is darker');
  }
});

test('a hue with nothing measured behind it still gets the tables', () => {
  // Bare angles have no measured tone: the presets' means apply.
  const bare = paletteFor([200]);
  assert.ok(Math.abs(lightOf(bare['--accent']) - 0.548) < 0.01,
    `the table accent moved to L ${lightOf(bare['--accent']).toFixed(3)}`);
  assert.deepEqual(paletteFor([{ h: 200, standing: 0 }]), bare,
    'a hue carrying no tone is the same as a bare angle');
});

test('the sheet and the ink share the first hue', () => {
  for (const h of [20, 140, 260]) {
    const v = paletteFor([h, (h + 90) % 360]);
    for (const key of ['--paper', '--paper-3', '--ink', '--rule']) {
      assert.ok(apart(hueOf(v[key]), h) < 12, `${key} at hue ${h} is ${hueOf(v[key])}`);
    }
  }
});

test('pictures with no colour in them yield no palette at all', () => {
  // Null, not grey: the caller then leaves the look alone.
  assert.equal(extractPalette([block('#808080'), block('#4a4a4a')]), null);
  assert.equal(extractPalette([]), null);
  assert.equal(paletteFor([]), null);
});

test('the same pictures always give the same palette', () => {
  // Fresh buffers and an extraction between, to catch leftover module state.
  const first = extractPalette([block('#1f7a72'), block('#c25c2b')]);
  assert.ok(first, 'two coloured pictures produced no palette');
  extractPalette([block('#4050c0'), block('#d8c020')]);
  const again = extractPalette([block('#1f7a72'), block('#c25c2b')]);
  assert.deepEqual(again, first);
});

// --- The seam ---

test('everything the extractor emits is something a look may hold', () => {
  // setPigments() runs safeVars(), which silently drops unknown tokens.
  const vars = paletteFor([200, 40, 320]);
  const kept = safeVars(vars);
  assert.deepEqual(Object.keys(kept).sort(), Object.keys(vars).sort());
  for (const key of Object.keys(vars)) {
    assert.ok(TOKENS.has(key), `${key} is not a token a look may set`);
  }
});

// --- A whole sheet from one chosen colour ---

test('the colour picked is the colour kept', () => {
  // Unlike paletteFor(), the exact colour is kept.
  for (const picked of ['#3355ff', '#c2410c', '#15803d', '#a21caf', '#facc15']) {
    assert.equal(paletteFromAccent(picked)['--accent'], picked);
  }
});

test('a pick brings the whole sheet with it', () => {
  const vars = paletteFromAccent('#3355ff');
  // All [data-palette] tokens, or the named palette shows through.
  assert.deepEqual(Object.keys(vars).sort(), [...PALETTE_TOKENS].sort());
});

test('the sheet a pick brings is the pick\'s own hue, not the table\'s', () => {
  const blue = oklch(0x33, 0x55, 0xff).h;
  const vars = paletteFromAccent('#3355ff');
  for (const key of ['--paper', '--paper-2', '--paper-3', '--ink', '--rule']) {
    const { h } = oklch(...[1, 3, 5].map(i => parseInt(vars[key].slice(i, i + 2), 16)));
    // 6 degrees: on a near-neutral paper one 8-bit step is several degrees.
    const off = Math.abs(((h - blue + 540) % 360) - 180);
    assert.ok(off < 6, `${key} is ${off.toFixed(1)} degrees off the pick`);
  }
});

test('the label on a picked accent is legible, whatever was picked', () => {
  // The pick cannot be darkened, so the label colour is chosen instead.
  for (let h = 0; h < 360; h += 7) {
    const picked = hex(0.62, 0.16, h);
    const vars = paletteFromAccent(picked);
    const ratio = contrast(vars['--accent'], vars['--accent-fg']);
    assert.ok(ratio >= 3, `hue ${h}: label on accent is only ${ratio.toFixed(2)}`);
  }
});

test('a grey is not a palette', () => {
  // No hue, only rounding noise.
  assert.equal(paletteFromAccent('#808080'), null);
  assert.equal(paletteFromAccent('#ffffff'), null);
  assert.equal(paletteFromAccent('#000000'), null);
});

test('a neutral palette is the whole sheet with no colour in it, the pick kept', () => {
  const lchOf = h => oklch(...[1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)));
  for (const picked of ['#8a8784', '#141216', '#f5f3ee']) {
    for (const tier of [0, 1, 2]) {
      const vars = neutralPalette(picked, { tier });
      // Every token a hued pick writes, or the named palette shows through the gaps.
      assert.deepEqual(Object.keys(vars).sort(), Object.keys(paletteFromAccent('#3355ff', { tier })).sort());
      assert.equal(vars['--accent'], picked);
      for (const key of ['--paper', '--paper-2', '--ink', '--rule', '--leafy', '--accent-warm']) {
        assert.ok(lchOf(vars[key]).C < 0.01, `${picked} at ${tier}: ${key} is ${vars[key]}`);
      }
      assert.ok(contrast(vars['--ink'], vars['--paper']) >= 7, `${picked} at ${tier}: ink`);
    }
  }
});

test('a pick that is not a colour is refused rather than guessed at', () => {
  assert.equal(paletteFromAccent('red'), null);
  assert.equal(paletteFromAccent('#abc'), null);
  assert.equal(paletteFromAccent(''), null);
  assert.equal(paletteFromAccent(null), null);
});

test('"Every photo" reads past the default count, up to its own cap', async () => {
  // Stubs the canvas, decode and fetch samplePixels() needs.
  const saved = { OffscreenCanvas: globalThis.OffscreenCanvas, createImageBitmap: globalThis.createImageBitmap };
  globalThis.OffscreenCanvas = class {
    getContext() {
      return { clearRect() {}, drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray(4) }) };
    }
  };
  globalThis.createImageBitmap = async () => ({ close() {} });
  const fetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(new Blob());
  try {
    const urls = Array.from({ length: ALL_SOURCES_MAX + 10 }, (_, n) => `blob:${n}`);
    assert.equal((await samplePixels(urls, ALL_SOURCES_MAX)).length, ALL_SOURCES_MAX);
    assert.equal((await samplePixels(urls, 1e9)).length, ALL_SOURCES_MAX, 'and never past it');
    assert.equal((await samplePixels(urls)).length, MAX_SOURCES, 'no limit is the default count');
  } finally {
    Object.assign(globalThis, saved, { fetch });
  }
});

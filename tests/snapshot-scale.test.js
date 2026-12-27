// exportScale(). iOS Safari silently blanks a canvas past 16,777,216 pixels, and
// MAX_EDGE alone allows 64 megapixels.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  exportScale, pixelsPerUnit, ppiOf, buildPdf, onPaper, EXPORT_DEFAULTS, parseShadows,
} from '../web/assets/js/ui/snapshot.ts';
import { DEFAULT_SCALE, paperMm, toUnits } from '../web/assets/js/measure.ts';

/** What WebKit draws. Not imported, or a moved limit would pass. */
const IOS_CEILING = 16777216;

/** Output pixels, rounded up as the renderer does. Only WebKit gets an
 *  `areaCap`. */
const output = (w, h, maxEdge, areaCap) => {
  const scale = exportScale(w, h, maxEdge, areaCap);
  return { w: Math.max(1, Math.ceil(w * scale)), h: Math.max(1, Math.ceil(h * scale)) };
};

/** The cap the module applies where an engine needs it. */
const CAP = 16_000_000;

test('a board smaller than both ceilings is drawn at 1:1', () => {
  assert.equal(exportScale(1200, 800), 1, 'nothing is ever enlarged, and a small board is untouched');
  const out = output(1200, 800);
  assert.deepEqual(out, { w: 1200, h: 800 });
});

test('a long thin board is still held to the edge cap', () => {
  // 20000x500 is only 10 megapixels, inside the area ceiling - only the edge
  // cap catches it, which is why there are two ceilings and not one.
  const out = output(20000, 500);
  assert.ok(Math.max(out.w, out.h) <= 8000, `long edge ${out.w} must be inside MAX_EDGE`);
});

test('a big square board is held to the area ceiling where the engine needs it', () => {
  // Passes the edge cap, far over the area one.
  const out = output(6000, 5000, undefined, CAP);
  assert.ok(out.w * out.h <= IOS_CEILING,
    `${out.w}x${out.h} = ${out.w * out.h} px must be inside the ${IOS_CEILING} ceiling`);
  assert.ok(Math.max(out.w, out.h) < 8000, 'and the area cap, not the edge cap, is what bound it');
});

test('an engine with no area limit is not capped at all', () => {
  // The edge cap still applies: it is about what a person wants.
  const asIs = output(6000, 5000, undefined, Infinity);
  assert.deepEqual(asIs, { w: 6000, h: 5000 }, 'a board inside the edge cap is untouched');
  assert.ok(asIs.w * asIs.h > IOS_CEILING, 'and is deliberately past what WebKit would draw');

  const huge = output(12000, 10000, undefined, Infinity);
  assert.equal(Math.max(huge.w, huge.h), 8000, 'the edge cap alone decides');
  assert.ok(huge.w * huge.h > IOS_CEILING, 'and 8000 x 6667 is 53 MP, uncapped');
});

test('the ceiling holds at every shape and size a board can be', () => {
  // Both sides round up, so the cap needs headroom.
  for (const w of [500, 1000, 4096, 6000, 8000, 30000, 120000]) {
    for (const h of [500, 1000, 4096, 6000, 8000, 30000, 120000]) {
      const out = output(w, h, undefined, CAP);
      assert.ok(out.w * out.h <= IOS_CEILING,
        `${w}x${h} world -> ${out.w}x${out.h} = ${out.w * out.h} px, past the ceiling`);
      assert.ok(Math.max(out.w, out.h) <= 8000, `${w}x${h} world -> long edge ${Math.max(out.w, out.h)}`);
    }
  }
});

test('the thumbnail keeps its own tighter budget', () => {
  // boardThumb() passes max * 4.
  const out = output(6000, 5000, 1440, Infinity);
  assert.ok(Math.max(out.w, out.h) <= 1440, `long edge ${Math.max(out.w, out.h)} must respect the caller's cap`);
});

// ---------------------------------------------------------------------------
// Resolution: dots per inch of board
// ---------------------------------------------------------------------------

test('a sheet of A4 at 300 ppi is the pixel size a printer expects', () => {
  // The answer depends on the paper, not the board's scale.
  for (const scale of [DEFAULT_SCALE, 1, 12.5]) {
    const a4 = paperMm('a4');
    const ppu = pixelsPerUnit(EXPORT_DEFAULTS.ppi, scale);
    const w = Math.round(toUnits(a4.w, scale) * ppu);
    const h = Math.round(toUnits(a4.h, scale) * ppu);
    assert.deepEqual({ w, h }, { w: 2480, h: 3508 }, `at ${scale} units/mm`);
  }
});

test('ppiOf undoes pixelsPerUnit', () => {
  for (const ppi of [72, 150, 300, 600]) {
    assert.ok(Math.abs(ppiOf(pixelsPerUnit(ppi, DEFAULT_SCALE), DEFAULT_SCALE) - ppi) < 1e-9);
  }
});

test('an export may enlarge, but never past either ceiling', () => {
  // `want` above 1 enlarges; the ceilings still win.
  assert.equal(exportScale(1000, 800, 8000, Infinity, 2.5), 2.5, 'what was asked for, when it fits');
  assert.equal(exportScale(4000, 800, 8000, Infinity, 2.5), 2, 'the edge cap binds first');
  const s = exportScale(3000, 3000, 8000, CAP, 2.5);
  assert.ok(Math.ceil(3000 * s) ** 2 <= IOS_CEILING, 'and the area cap still holds where it applies');
});

test('a shadow stack is read whatever colour syntax the engine computes', () => {
  // Chromium's computed --item-shadow uses color(), not rgba().
  const edge = 'color(srgb 0.192157 0.14902 0.105882 / 0.11) 0px 1px 1px 0px, '
    + 'color(srgb 0.192157 0.14902 0.105882 / 0.34) 0px 10px 22px -10px';
  assert.deepEqual(parseShadows(edge), [
    { color: 'color(srgb 0.192157 0.14902 0.105882 / 0.11)', x: 0, y: 1, blur: 1, spread: 0 },
    { color: 'color(srgb 0.192157 0.14902 0.105882 / 0.34)', x: 0, y: 10, blur: 22, spread: -10 },
  ]);
  // The legacy comma syntax must not be split at its own commas.
  assert.deepEqual(parseShadows('rgba(0, 0, 0, 0.2) 2px 3px 4px 0px'),
    [{ color: 'rgba(0, 0, 0, 0.2)', x: 2, y: 3, blur: 4, spread: 0 }]);
  assert.deepEqual(parseShadows('none'), []);
  assert.deepEqual(parseShadows('rgb(0, 0, 0) 0px 0px 0px 1px inset'), [], 'nothing casts inward');
});

test('the PDF page is the board\'s real size, not its pixel count', () => {
  // An A4 picture at 300 ppi is a 595 x 842 point page, not 2480 x 3508.
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  return buildPdf(jpeg, 2480, 3508, 300).text().then(pdf => {
    const box = pdf.match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/);
    assert.ok(box, 'a MediaBox');
    assert.ok(Math.abs(+box[1] - 595.2) < 0.1 && Math.abs(+box[2] - 841.92) < 0.1,
      `page is ${box[1]} x ${box[2]} pt`);
    assert.match(pdf, /\/Width 2480 \/Height 3508/, 'the image keeps every pixel');
    assert.match(pdf, new RegExp(`q ${box[1]} 0 0 ${box[2]} 0 0 cm`), 'and fills the page');
  });
});

test('a board on a sheet fits inside its margin, and the sheet turns to suit it', () => {
  for (const [w, h, margin] of [[4000, 900, 10], [900, 4000, 10], [1000, 1000, 0], [300, 200, 500]]) {
    const { page, per, margin: edge } = onPaper(w, h, 'a4', margin);
    assert.equal(page.w > page.h, w > h, `${w} x ${h}: the long side along the long side`);
    const roomW = page.w * per - edge * 2, roomH = page.h * per - edge * 2;
    assert.ok(roomW >= w - 1e-6 && roomH >= h - 1e-6, `${w} x ${h} fits`);
    assert.ok(Math.min(roomW - w, roomH - h) < 1e-6, 'and touches on one side');
    assert.ok(edge / per <= Math.min(margin, 52.5) + 1e-9, 'the margin is the paper’s, and leaves it half');
  }
  assert.equal(onPaper(1, 1, '', 0), null);
});

test('a PDF on A4 is A4 to the point, whatever its pixels round to', async () => {
  const pdf = await buildPdf(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), 3509, 2481, 300, paperMm('a4', true)).text();
  assert.match(pdf, /\/MediaBox \[0 0 841\.89 595\.28\]/);
});

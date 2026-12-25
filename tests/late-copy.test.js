// A photo card's display copy is made after the card is built, and it can
// land on a card that has changed since: one zoomed past it onto the
// original (canvas/hires.ts), or one thrown away. Driven with stand-in
// <img> objects, no document.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { landDisplay, releaseImages } from '../web/assets/js/canvas/renderers.ts';

const img = (patch = {}) => ({
  isConnected: true, src: '', dataset: {},
  removeAttribute(name) { if (name === 'src') this.src = ''; },
  ...patch,
});

test('a copy lands on a mounted card, and on one not mounted yet', () => {
  const live = img({ src: 'blob:thumb' });
  landDisplay(live, 'blob:copy');
  assert.equal(live.src, 'blob:copy');
  const fresh = img({ isConnected: false });
  landDisplay(fresh, 'blob:copy');
  assert.equal(fresh.src, 'blob:copy');
  // One still waiting for its thumbnail before mounting must take the copy.
  const waiting = img({ isConnected: false, src: 'blob:thumb', closest: s => (s === '[data-landing]' ? {} : null) });
  landDisplay(waiting, 'blob:copy');
  assert.equal(waiting.src, 'blob:copy');
});

test('a copy never loads into a picture whose card was thrown away', () => {
  // releaseImages() clears src, so `!img.src` cannot tell a discarded card; a
  // copy set on one is never freed by Chromium.
  const gone = img({ src: 'blob:thumb' });
  releaseImages({ querySelectorAll: () => [gone] });
  gone.isConnected = false;
  landDisplay(gone, 'blob:copy');
  assert.equal(gone.src, '');
});

test('a card zoomed onto its original keeps it, and returns to the copy', () => {
  // The late copy becomes the one a zoom-out returns to.
  const sharp = img({ src: 'asset:original', dataset: { hires: 'on' }, _copyUrl: 'blob:thumb' });
  landDisplay(sharp, 'blob:copy');
  assert.equal(sharp.src, 'asset:original');
  assert.equal(sharp._copyUrl, 'blob:copy');
});

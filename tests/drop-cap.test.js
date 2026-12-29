// The five-hundred-file cap. filesFrom() stops at MAX_FILES, so importFiles()
// never sees an overflow from a drop: filesFrom() itself must report the cut.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { filesFrom, importFiles, MAX_FILES } from '../web/assets/js/import/drop.ts';
import { IMPORT_LIMITS } from '../web/assets/js/import/budget.ts';
import { setRiskPrompt, resetConsent } from '../web/assets/js/consent.ts';

/** A FileSystemFileEntry, as much of one as the walk actually asks about. */
const fileEntry = name => ({
  isFile: true,
  isDirectory: false,
  file: cb => cb({ name, size: 1, type: 'image/jpeg' }),
});

/** A directory entry whose reader hands back `count` files, in batches of 100. */
function dirEntry(count) {
  return {
    isFile: false,
    isDirectory: true,
    // A fresh reader starts from the top, as the real one does - which is
    // what lets "Take all of them" walk the same entry again.
    createReader: (served = 0) => ({
      readEntries(cb) {
        // The real API returns at most ~100 per call, empty at the end -
        // the loop condition walkEntry() drains on.
        const batch = Math.min(100, count - served);
        const out = Array.from({ length: batch }, (_, i) => fileEntry(`p${served + i}.jpg`));
        served += batch;
        cb(out);
      },
    }),
  };
}

const drop = entries => ({
  items: entries.map(entry => ({ webkitGetAsEntry: () => entry })),
  files: [],
});

/** A named directory entry holding exactly these children, in one batch. */
function folder(name, children) {
  return {
    name,
    isFile: false,
    isDirectory: true,
    createReader: () => {
      let served = false;
      return { readEntries(cb) { cb(served ? [] : children); served = true; } };
    },
  };
}

test('a dropped folder spreads its own files, and each folder in it is one card', async () => {
  const got = await filesFrom(drop([folder('trip', [
    fileEntry('a.jpg'),
    folder('raw', [fileEntry('b.jpg'), folder('x', [fileEntry('c.jpg')])]),
    folder('empty', []),
  ])]));
  assert.deepEqual(got.files.map(f => f.name), ['a.jpg']);
  // An empty folder lands as nothing, and paths are below the card's folder.
  assert.deepEqual(got.folders.map(f => [f.name, f.entries.map(e => e.path)]), [['raw', ['b.jpg', 'x/c.jpg']]]);
  assert.equal(got.fromFolder, true);
});

/** A text file that says it is `size` big, or whose bytes cannot be read. */
function textFile(name, { size, broken = false } = {}) {
  const file = new File([`words of ${name}`], name, { type: 'text/plain' });
  if (size) Object.defineProperty(file, 'size', { value: size });
  if (broken) {
    const no = () => { throw new DOMException('gone', 'NotReadableError'); };
    for (const key of ['arrayBuffer', 'slice', 'stream', 'text']) Object.defineProperty(file, key, { value: no });
  }
  return { path: name, file };
}

test('one file that cannot be read does not take its folder card with it', async () => {
  const folderOf = entries => importFiles([{ name: 'raw', entries }], { x: 0, y: 0 });
  const [card] = await folderOf([textFile('a.txt'), textFile('b.txt', { broken: true })]);
  assert.deepEqual(card.meta.files.map(f => f.path), ['a.txt']);
  assert.deepEqual(await folderOf([textFile('c.txt', { broken: true })]), [], 'nothing readable is no card');
});

test('a folder card is asked about at the size of its files together', async () => {
  const asked = [];
  setRiskPrompt(async opts => { asked.push(opts); return 'no'; });
  try {
    const third = IMPORT_LIMITS.batchBytes * 0.4;
    const big = ['a.txt', 'b.txt', 'c.txt'].map(name => textFile(name, { size: third }));
    assert.deepEqual(await importFiles([{ name: 'raw', entries: big }], { x: 0, y: 0 }), []);
    assert.equal(asked.length, 1);
  } finally {
    setRiskPrompt(null);
    resetConsent();
  }
});

test('a folder walked past the cap says so', async () => {
  const got = await filesFrom(drop([dirEntry(MAX_FILES + 250)]));
  assert.equal(got.files.length, MAX_FILES, 'the cap is applied');
  assert.equal(got.fromFolder, true);
  assert.equal(got.truncated, true, 'and the caller is told, rather than left to infer it');
});

test('a folder of exactly the cap is not reported as cut', async () => {
  // Reaching the cap is not crossing it.
  const got = await filesFrom(drop([dirEntry(MAX_FILES)]));
  assert.equal(got.files.length, MAX_FILES);
  assert.equal(got.truncated, false);
  const over = await filesFrom(drop([dirEntry(MAX_FILES + 1)]));
  assert.equal(over.files.length, MAX_FILES, 'the file past the cap is seen, not read');
  assert.equal(over.truncated, true);
});

test('"Take all of them" walks the same drop again with no cap', async () => {
  const got = await filesFrom(drop([dirEntry(MAX_FILES + 250)]));
  assert.equal(got.files.length, MAX_FILES);
  const all = await got.all();
  assert.equal(all.files.length, MAX_FILES + 250);
  assert.equal(all.more, false);
});

test('a folder card past the cap is walked whole the second time too', async () => {
  const got = await filesFrom(drop([folder('trip', [dirEntry(0), folder('many', [
    ...Array.from({ length: MAX_FILES + 10 }, (_, i) => fileEntry(`m${i}.jpg`)),
  ])])]));
  assert.equal(got.truncated, true);
  assert.equal(got.folders[0].entries.length, MAX_FILES);
  const all = await got.all();
  assert.equal(all.folders[0].entries.length, MAX_FILES + 10);
});

test('a folder that fits reports nothing cut', async () => {
  const got = await filesFrom(drop([dirEntry(12)]));
  assert.equal(got.files.length, 12);
  assert.equal(got.truncated, false);
});

test('loose files dropped without a folder are not a walk', async () => {
  const got = await filesFrom(drop([fileEntry('a.jpg'), fileEntry('b.jpg')]));
  assert.equal(got.files.length, 2);
  assert.equal(got.fromFolder, false);
  assert.equal(got.truncated, false);
});

test('a browser with no entries API falls back to the flat list', async () => {
  // Nothing was walked, so nothing was cut here; importFiles() caps it.
  const got = await filesFrom({
    items: [],
    files: [{ name: 'a.jpg', size: 1, type: 'image/jpeg' }],
  });
  assert.equal(got.files.length, 1);
  assert.equal(got.truncated, false);
});

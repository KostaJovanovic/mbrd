// Card files outside the desktop app: their names, which kinds may be opened,
// which files a watched folder brings, and the room made for them in the fence.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { lastChange } from '../desktop/atomic.mts';
import { distinct, plainFile } from '../desktop/outside-names.mts';
import { fresh, readable, readWatches } from '../desktop/watched-list.mts';
import { isDraggedOut, noteDraggedOut, opensOutside } from '../web/assets/js/import/outside.ts';
import { roomInFence } from '../web/assets/js/arrange/fence-room.ts';
import { initOutside } from '../web/assets/js/ui/outside.ts';
import { setPlatform } from '../web/assets/js/platform/platform.ts';
import { currentBoardId } from '../web/assets/js/storage/storage.ts';
import { getAsset } from '../web/assets/js/storage/assets.ts';
import { addItems, byId } from '../web/assets/js/state.ts';

test('a file name from the page never leaves its folder', () => {
  assert.equal(plainFile('..\\..\\Start Menu\\a.png'), 'a.png');
  assert.equal(plainFile('/etc/passwd'), 'passwd');
  assert.equal(plainFile('..'), 'file');
  assert.equal(plainFile(null), 'file');
  assert.equal(plainFile('con.png'), '_con.png');
  assert.equal(plainFile('a:b*?.png'), 'ab.png');
  const long = plainFile('x'.repeat(400) + '.jpeg');
  assert.ok(long.endsWith('.jpeg') && long.length < 140);
  assert.deepEqual(distinct(['a.png', 'A.png', 'b', 'a.png']), ['a.png', 'A (2).png', 'b', 'a (3).png']);
});

test('nothing that runs is opened in another program', () => {
  for (const ext of ['exe', 'bat', 'cmd', 'js', 'ps1', 'lnk', 'scr', 'msi', 'py', 'sh', 'reg', 'html', 'chm', 'docm', 'xlsm', 'url', '', '__proto__']) {
    assert.equal(opensOutside(ext), false, ext);
  }
  for (const ext of ['png', 'jpg', 'psd', 'svg', 'mp4', 'wav', 'pdf', 'docx', 'txt', 'blend']) {
    assert.equal(opensOutside(ext), true, ext);
  }
});

test('a drag brought back is known, and another drop is not', () => {
  noteDraggedOut([{ name: 'a.png', size: 3 }]);
  assert.equal(isDraggedOut([{ name: 'a.png', size: 4 }]), false);
  assert.equal(isDraggedOut([{ name: 'a.png', size: 3 }]), true);
  assert.equal(isDraggedOut([{ name: 'a.png', size: 3 }]), false, 'dropped again later, it is added');
  assert.equal(isDraggedOut([]), false);
});

test('a watched folder brings what it has not brought, once', () => {
  assert.deepEqual(fresh(['a', 'b'], ['b', 'c']), { news: ['c'], seen: ['b'] });
  assert.deepEqual(readWatches('nonsense'), []);
  assert.deepEqual(readWatches('[{"board":"b","fence":"f","folder":"/x","seen":["a",1]},{"board":1}]'),
    [{ board: 'b', fence: 'f', folder: '/x', seen: ['a'] }]);
});

test('empty files in a watched folder do not hold up the rest', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mbrd-watched-'));
  try {
    const names = [...Array(21).keys()].map(n => `${n}.txt`).concat('photo.jpg', 'second.jpg');
    for (const name of names) writeFileSync(join(dir, name), name.endsWith('.txt') ? '' : 'x');
    assert.deepEqual(await readable(dir, [...names, 'gone.jpg'], 20), ['photo.jpg', 'second.jpg']);
    writeFileSync(join(dir, '3.txt'), 'words');
    assert.deepEqual(await readable(dir, names, 2), ['3.txt', 'photo.jpg']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  assert.match(readFileSync(join(import.meta.dirname, '../desktop/watched.ts'), 'utf8'), /const next = await readable\(/);
});

test('a file saved in place this week keeps its old folder', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mbrd-outside-'));
  try {
    const file = join(dir, 'a.png');
    writeFileSync(file, 'x');
    const old = new Date(Date.now() - 8 * 864e5), now = new Date();
    utimesSync(file, now, now);
    utimesSync(dir, old, old);
    assert.ok(Date.now() - await lastChange(dir) < 864e5);
    utimesSync(file, old, old);
    assert.ok(Date.now() - await lastChange(dir) > 7 * 864e5);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  assert.match(readFileSync(join(import.meta.dirname, '../desktop/outside.ts'), 'utf8'), /await lastChange\(path\) > KEEP_MS/);
});

const box = c => ({ x0: c.x - c.w / 2, x1: c.x + c.w / 2, y0: c.y - c.h / 2, y1: c.y + c.h / 2 });
const apart = (a, b) => a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0;
const holds = (f, c) => c.x0 >= f.x0 - 0.1 && c.x1 <= f.x1 + 0.1 && c.y0 >= f.y0 - 0.1 && c.y1 <= f.y1 + 0.1;

test('new cards take free room in the fence, which grows only when it is full', () => {
  const fence = { x0: 0, x1: 400, y0: 0, y1: 300 };
  const there = [{ x0: 0, x1: 190, y0: 160, y1: 300 }];
  const one = roomInFence(fence, there, [], [{ w: 190, h: 140 }], 10);
  assert.deepEqual(one.fence, fence);
  assert.deepEqual(box(one.cards[0]), { x0: 200, x1: 390, y0: 160, y1: 300 });

  const cards = Array.from({ length: 9 }, () => ({ w: 180, h: 130 }));
  for (const outside of [[], [{ x0: 0, x1: 400, y0: -500, y1: -50 }]]) {
    const many = roomInFence(fence, there, outside, cards, 10);
    const all = [...there, ...many.cards.map(box)];
    all.forEach((a, i) => all.slice(i + 1).forEach(b => assert.ok(apart(a, b), 'no card on another')));
    for (const c of all) assert.ok(holds(many.fence, c), 'every card is in the fence');
    for (const o of outside) assert.ok(apart(many.fence, o), 'and no other card is taken in');
  }
});

test('many cards in a narrow fence do not make a strip', () => {
  const { fence } = roomInFence({ x0: 0, x1: 200, y0: 0, y1: 200 }, [], [], Array.from({ length: 45 }, () => ({ w: 180, h: 130 })), 10);
  const shape = (fence.y1 - fence.y0) / (fence.x1 - fence.x0);
  assert.ok(shape > 0.5 && shape < 2, `about square, not ${shape}`);
});

test('a card wider than the fence is made to fit', () => {
  const { cards, fence } = roomInFence({ x0: 0, x1: 100, y0: 0, y1: 100 }, [], [], [{ w: 400, h: 200 }], 10);
  assert.deepEqual([cards[0].w, cards[0].h], [100, 50]);
  assert.deepEqual(fence, { x0: 0, x1: 100, y0: 0, y1: 100 });
});

test('a second save from the other app, made while the first is being put in, is put in too', async t => {
  t.after(() => setPlatform(null));
  const [card] = addItems([{ type: 'text', name: 'words.txt', w: 200, h: 200, meta: {} }]);
  const saves = ['first'];
  const edit = { id: 'e', board: await currentBoardId(), items: [card.id] };
  let tell, ended;
  const done = new Promise(ok => { ended = ok; });
  setPlatform({
    setDocument() {},
    outside: {
      onEdited: fn => { tell = fn; },
      waiting: async () => (saves.length ? [edit] : []),
      async take() {
        const words = saves.pop();
        // The other app saves again just after this was read.
        if (words === 'first') setImmediate(() => { saves.push('second'); tell(edit); });
        await new Promise(ok => setTimeout(ok, 20));
        return new File([words], 'words.txt', { type: 'text/plain' });
      },
      async follow(_id, now) { edit.items.push(now); if (edit.items.length === 3) ended(); },
    },
  });
  initOutside();
  tell(edit);
  await done;
  assert.equal(await getAsset(byId(edit.items.at(-1)).asset.hash).blob.text(), 'second');
});

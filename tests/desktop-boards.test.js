// desktop/boards.ts and files.ts themselves, with a stand-in for Electron, on a
// real folder: what makes, names, renames and bins the board files.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let home, root, boards;
const binned = [];
const bytes = text => new TextEncoder().encode(text).buffer;
const words = path => readFile(path, 'utf8');

before(async () => {
  home = await mkdtemp(join(tmpdir(), 'mbrd-boards-'));
  globalThis.standIn = {
    app: { getPath: name => join(home, name), getVersion: () => '0' },
    shell: { trashItem: async path => { binned.push(path); await rm(path); } },
  };
  const hooks = registerHooks({
    resolve: (spec, ctx, next) => (spec === 'electron' ? { url: 'data:text/javascript,'
      + 'export const { app, shell } = globalThis.standIn; export const dialog = {}, BrowserWindow = {};', shortCircuit: true } : next(spec, ctx)),
  });
  boards = await import('../desktop/boards.ts');
  hooks.deregister();
  await mkdir(join(home, 'documents'));
  root = boards.chooseFolder(false);
});

after(async () => {
  delete globalThis.standIn;
  await rm(home, { recursive: true, force: true });
});

test('a new board, a renamed one and a benchmark never land on a file that is there', async () => {
  assert.equal(root, join(home, 'documents', 'mbrd'));
  // At once, as two windows would.
  const [a, b] = await Promise.all([boards.create('Trip.mbrd', bytes('first')), boards.create('Trip.mbrd', bytes('second'))]);
  assert.notEqual(a.path, b.path);
  assert.deepEqual([await words(a.path), await words(b.path)], ['first', 'second']);

  const other = await boards.create('Other.mbrd', bytes('other'));
  const moved = await boards.rename(other.path, 'Trip.mbrd');
  assert.ok(![a.path, b.path].includes(moved.path));
  assert.deepEqual(await Promise.all([a, b, moved].map(r => words(r.path))), ['first', 'second', 'other']);
  assert.equal((await boards.rename(a.path, a.name)).path, a.path, 'its own name is not taken');
  assert.equal((await boards.rename(a.path, 'TRIP.mbrd')).name, 'TRIP.mbrd');

  const names = (await readdir(root)).filter(n => !n.startsWith('.'));
  assert.equal(names.length, 3, 'nothing half-written is left');
  assert.deepEqual((await boards.list()).files.map(f => f.name).sort(), names.sort());
  const [one, two] = await Promise.all([1, 2].map(n => boards.saveBench('mbrd-bench-a.json', `${n}`)));
  assert.deepEqual([await words(one), await words(two)], ['1', '2']);
});

test('a portable copy lists the computer\'s boards too, and copies one either way', async () => {
  const { getPath } = globalThis.standIn.app;
  await assert.rejects(boards.send((await boards.create('Lone.mbrd', bytes('lone'))).path));
  // The test above leaves TRIP.mbrd, which on Linux is another name.
  await boards.create('Trip.mbrd', bytes('on the computer'));
  // app is the object boards.ts holds, so its folder moves by the method.
  globalThis.standIn.app.getPath = name => join(home, name === 'userData' ? 'stick/data' : name);
  try {
    const own = boards.chooseFolder(true, true);
    assert.equal(own, join(home, 'stick/data/boards'));
    const mine = await boards.create('Trip.mbrd', bytes('on the stick'));
    assert.ok(mine.path.startsWith(own), 'a new board stays in the portable copy');

    const { files, computer } = await boards.list();
    assert.equal(computer, root);
    const side = path => files.find(f => f.path === path)?.portable;
    assert.equal(side(mine.path), true);
    assert.equal(side(join(root, 'Lone.mbrd')), false);

    // Trip.mbrd is there already, as another board.
    const out = await boards.send(mine.path);
    assert.ok(out.path.startsWith(root) && out.name !== 'Trip.mbrd');
    assert.deepEqual([await words(out.path), await words(mine.path)], ['on the stick', 'on the stick']);
    const back = await boards.send(join(root, 'Lone.mbrd'));
    assert.equal(back.path, join(own, 'Lone.mbrd'));
    assert.equal(await words(back.path), 'lone');
  } finally {
    globalThis.standIn.app.getPath = getPath;
    boards.chooseFolder(false);
  }
});

test('only a board of the folder is renamed or binned', async () => {
  const { path } = await boards.create('Going.mbrd', bytes('x'));
  await boards.trash(path);
  assert.deepEqual(binned, [path]);
  const away = join(home, 'Away.mbrd');
  await writeFile(away, 'mine');
  await assert.rejects(boards.trash(away));
  await assert.rejects((async () => boards.rename(away, 'New.mbrd'))());
  assert.equal(await words(away), 'mine');
  assert.deepEqual(binned, [path]);
});

// desktop/backups.mts: one copy per interval, the newest KEEP, and nothing for a
// board that is not on disk yet. Run against a real temporary folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keepBackup, folderFor, moveBackups, settleBackups, INTERVAL_MS, KEEP } from '../desktop/backups.mts';

async function scratch(body) {
  const dir = await mkdtemp(join(tmpdir(), 'mbrd-backups-'));
  try { await body(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}

test('a board not yet on disk keeps nothing', () => scratch(async dir => {
  assert.equal(await keepBackup(join(dir, 'none.mbrd'), join(dir, 'backups')), null);
}));

test('one copy per interval, however often it saves', () => scratch(async dir => {
  const board = join(dir, 'Kitchen.mbrd');
  const into = join(dir, 'backups');
  await writeFile(board, 'one');
  const t0 = Date.now();
  const first = await keepBackup(board, into, t0);
  assert.ok(first);
  assert.equal(await keepBackup(board, into, t0 + 1000), null, 'too soon');
  // The interval is read off the copy's own time, so age it rather than wait.
  await utimes(first, (t0 - INTERVAL_MS - 1) / 1000, (t0 - INTERVAL_MS - 1) / 1000);
  assert.ok(await keepBackup(board, into, t0 + 2000), 'past the interval');
  assert.equal((await readdir(folderFor(into, board))).length, 2);
}));

test('the interval counts from the copy, not from the board\'s own time', () => scratch(async dir => {
  const board = join(dir, 'Kitchen.mbrd');
  const into = join(dir, 'backups');
  await writeFile(board, 'one');
  const now = Date.now(), before = (now - 2 * 60 * 60 * 1000) / 1000;
  await utimes(board, before, before);
  // Left by a copy that was killed two hours ago.
  const torn = join(folderFor(into, board), '2026-01-01T00-00-00-000Z.mbrd-tmp');
  await mkdir(folderFor(into, board), { recursive: true });
  await writeFile(torn, 'on');
  await utimes(torn, before, before);
  assert.ok(await keepBackup(board, into, now));
  assert.equal(await keepBackup(board, into, now + 60_000), null, 'a minute later');
  assert.equal((await readdir(folderFor(into, board))).length, 1);
}));

test('only the newest KEEP stay', () => scratch(async dir => {
  const board = join(dir, 'Kitchen.mbrd');
  const into = join(dir, 'backups');
  await writeFile(board, 'bytes');
  const folder = folderFor(into, board);
  let at = Date.UTC(2026, 0, 1);
  for (let i = 0; i < KEEP + 3; i++) {
    const copy = await keepBackup(board, into, at);
    assert.ok(copy, `copy ${i}`);
    await utimes(copy, (at - INTERVAL_MS * 2) / 1000, (at - INTERVAL_MS * 2) / 1000);
    at += INTERVAL_MS * 2;
  }
  const left = (await readdir(folder)).sort();
  assert.equal(left.length, KEEP);
  // Copies every half hour from midnight: 00:00, 00:30 and 01:00 went.
  assert.match(left[0], /^2026-01-01T01-30/, 'the three oldest went');
}));

test('a renamed board takes its copies along, and a deleted board keeps its own', () => scratch(async dir => {
  const [from, to, into] = ['Kitchen.mbrd', 'Bath.mbrd', 'backups'].map(n => join(dir, n));
  await writeFile(to, 'deleted');
  await keepBackup(to, into, 1000);
  await rm(to);
  await writeFile(from, 'mine');
  await keepBackup(from, into, 2000);
  await rename(from, to);
  await moveBackups(from, to, into, 3000);

  const folder = folderFor(into, to);
  const mine = await readdir(folder);
  assert.equal(mine.length, 1, 'only its own');
  assert.equal(await readFile(join(folder, mine[0]), 'utf8'), 'mine');
  assert.equal((await readdir(`${folder}-3000`)).length, 1, 'the deleted board\'s copy is still on disk');
  await assert.rejects(readdir(folderFor(into, from)), { code: 'ENOENT' });
}));

test('a board with no copies yet renames without them', () => scratch(async dir => {
  await moveBackups(join(dir, 'a.mbrd'), join(dir, 'b.mbrd'), join(dir, 'backups'));
}));

/** As v1.0.48 and earlier named a board's folder. */
const oldFolder = (into, path, name) => join(into, `${name}-${createHash('sha256').update(path).digest('hex').slice(0, 8)}`);

test('a boards folder that moves keeps its copies', () => scratch(async dir => {
  const [was, now] = ['one', 'two'].map(n => join(dir, n));
  await mkdir(was);
  await writeFile(join(was, 'Kitchen.mbrd'), 'mine');
  await keepBackup(join(was, 'Kitchen.mbrd'), join(was, '.autosave'), 1000);
  await rename(was, now);
  assert.equal((await readdir(folderFor(join(now, '.autosave'), join(now, 'Kitchen.mbrd')))).length, 1);
}));

test('copies kept under the whole path are found again, moved or not', () => scratch(async dir => {
  for (const [home, past] of [['still', 'still'], ['moved', 'gone']]) {
    const at = join(dir, home), into = join(at, '.autosave');
    const old = n => oldFolder(into, join(dir, past, `${n}.mbrd`), n);
    for (const n of ['Kitchen', 'Bath']) {
      await mkdir(old(n), { recursive: true });
      await writeFile(join(at, `${n}.mbrd`), n);
      await writeFile(join(old(n), '2026-01-01T00-00-00-000Z.mbrd'), n);
    }
    // Two that fit by name: nobody can say whose they are, so both stay.
    await mkdir(oldFolder(into, '/elsewhere/Bath.mbrd', 'Bath'));
    await settleBackups(into);
    assert.equal((await readdir(folderFor(into, join(at, 'Kitchen.mbrd')))).length, 1, home);
    const bath = await readdir(folderFor(into, join(at, 'Bath.mbrd'))).catch(() => []);
    assert.equal(bath.length, home === 'still' ? 1 : 0, home);
  }
}));

test('another folder\'s board of the same name is left its copies', () => scratch(async dir => {
  const into = join(dir, '.autosave');
  const theirs = oldFolder(into, '/elsewhere/Bath.mbrd', 'Bath');
  await mkdir(theirs, { recursive: true });
  await mkdir(oldFolder(into, join(dir, 'Kitchen.mbrd'), 'Kitchen'));
  for (const n of ['Kitchen', 'Bath']) await writeFile(join(dir, `${n}.mbrd`), n);
  await settleBackups(into);
  assert.deepEqual(await readdir(theirs), []);
}));

test('a board renamed before anything else takes its old-named copies along', () => scratch(async dir => {
  const into = join(dir, '.autosave');
  const [from, to] = ['Kitchen.mbrd', 'Bath.mbrd'].map(n => join(dir, n));
  await mkdir(oldFolder(into, from, 'Kitchen'), { recursive: true });
  await writeFile(join(oldFolder(into, from, 'Kitchen'), 'a.mbrd'), 'mine');
  await writeFile(to, 'mine');
  await moveBackups(from, to, into, 3000);
  assert.deepEqual(await readdir(folderFor(into, to)), ['a.mbrd']);
}));

test('two boards with one name keep apart', () => {
  assert.notEqual(folderFor('/b', '/one/Kitchen.mbrd'), folderFor('/b', '/two/Kitchen.mbrd'));
});

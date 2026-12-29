// desktop/backups.mts: one copy per interval, the newest KEEP, and nothing for a
// board that is not on disk yet. Run against a real temporary folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keepBackup, folderFor, moveBackups, INTERVAL_MS, KEEP } from '../desktop/backups.mts';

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

test('two boards with one name keep apart', () => {
  assert.notEqual(folderFor('/b', '/one/Kitchen.mbrd'), folderFor('/b', '/two/Kitchen.mbrd'));
});

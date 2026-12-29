// The desktop's atomic write (desktop/atomic.mts): a temp file flushed to the
// disk before the rename, so a power loss cannot keep the rename and lose the
// bytes. The flush itself cannot be seen from a test; what can be held is that
// the result is right and that every writer of a board or a store value goes
// through this one function.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { copyAway, STALE_TMP_MS, sweepTemps, writeAtomic } from '../desktop/atomic.mts';

const DESKTOP = join(import.meta.dirname, '..', 'desktop');

test('a write replaces the file whole and leaves no temp file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mbrd-atomic-'));
  try {
    const target = join(dir, 'a.mbrd');
    writeFileSync(target, 'old and longer');
    await writeAtomic(target, Buffer.from('new'), target + '.mbrd-tmp', true);
    assert.equal(readFileSync(target, 'utf8'), 'new');
    await writeAtomic(target, 'text', target + '.tmp');
    assert.equal(readFileSync(target, 'utf8'), 'text');
    assert.deepEqual(readdirSync(dir), ['a.mbrd']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a write into a missing folder fails and keeps nothing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mbrd-atomic-'));
  try {
    const target = join(dir, 'gone', 'a.mbrd');
    await assert.rejects(writeAtomic(target, 'x', target + '.tmp'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a write that fails takes its temp file with it', async () => {
  // A full disk, or here a rename onto a folder.
  const dir = mkdtempSync(join(tmpdir(), 'mbrd-atomic-'));
  try {
    const target = join(dir, 'a.mbrd');
    mkdirSync(target);
    await assert.rejects(writeAtomic(target, 'x', target + '.mbrd-tmp'));
    assert.deepEqual(readdirSync(dir), ['a.mbrd']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('two writes to one store key at once each have a temp file of their own', async () => {
  // A shared temp name would mix the two writes' bytes. store.ts needs
  // Electron, so its temp name is read as text.
  const store = readFileSync(join(DESKTOP, 'store.ts'), 'utf8');
  assert.match(store, /writeAtomic\(file, encode\(value\), `\$\{file\}\.\$\{randomUUID\(\)\}\.tmp`\)/);
  const dir = mkdtempSync(join(tmpdir(), 'mbrd-atomic-'));
  try {
    const target = join(dir, 'key');
    const a = 'a'.repeat(1 << 20), b = 'b'.repeat(1 << 20);
    await Promise.all([writeAtomic(target, a, target + '.1.tmp'), writeAtomic(target, b, target + '.2.tmp')]);
    assert.ok([a, b].includes(readFileSync(target, 'utf8')));
    assert.deepEqual(readdirSync(dir), ['key']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('writes to one target at once land in the order they were asked for', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mbrd-atomic-'));
  try {
    const target = join(dir, 'key');
    // The first is the slowest: side by side, it would land last.
    const texts = Array.from({ length: 12 }, (_, i) => String(i).repeat(i ? 10 : 1 << 22));
    await Promise.all(texts.map((text, i) => writeAtomic(target, text, `${target}.${i}.tmp`)));
    assert.equal(readFileSync(target, 'utf8'), texts.at(-1));
    assert.deepEqual(readdirSync(dir), ['key']);
    // One that fails does not hold up the next.
    const [bad, good] = await Promise.allSettled([
      writeAtomic(target, 'x', join(dir, 'gone', 'x.tmp')), writeAtomic(target, 'after', target + '.tmp')]);
    assert.equal(bad.status, 'rejected');
    assert.equal(good.status, 'fulfilled');
    assert.equal(readFileSync(target, 'utf8'), 'after');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a write Windows refuses for a moment is tried again', { skip: process.platform !== 'win32' }, async () => {
  // A folder in the way is refused with the EPERM a scanned file gives, every time.
  const dir = mkdtempSync(join(tmpdir(), 'mbrd-atomic-'));
  try {
    const target = join(dir, 'key');
    mkdirSync(target);
    setTimeout(() => rmdirSync(target), 60);
    await writeAtomic(target, 'new', target + '.tmp');
    assert.equal(readFileSync(target, 'utf8'), 'new');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an append counts what the disk took, and a short write is not a save', () => {
  // Read as text: files.ts needs Electron. A short write that counted as done
  // would leave a tail with no directory, and the page would think it saved.
  const files = readFileSync(join(DESKTOP, 'files.ts'), 'utf8');
  const append = /export async function append\([\s\S]*?\n\}/.exec(files)[0];
  assert.match(append, /const \{ bytesWritten \} = await handle\.write\(/);
  assert.match(append, /while \(done < bytes\.byteLength\)/);
  assert.match(append, /if \(bytesWritten <= 0\) throw/);
});

test('every board and store write goes through writeAtomic', () => {
  for (const file of ['files.ts', 'boards.ts', 'store.ts']) {
    const src = readFileSync(join(DESKTOP, file), 'utf8');
    assert.match(src, /import \{[^}]*\bwriteAtomic \} from '\.\/atomic\.mts';/, file);
    assert.doesNotMatch(src, /\b(writeFile(Sync)?|createWriteStream)\(/,`${file} writes a file without the flush`);
  }
});

test('a temp file a dead write left is deleted, and a live one is not', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mbrd-atomic-'));
  try {
    for (const name of ['key', 'key.1.tmp', 'key.2.tmp']) writeFileSync(join(dir, name), 'x');
    const old = new Date(Date.now() - 2 * STALE_TMP_MS);
    utimesSync(join(dir, 'key'), old, old);
    utimesSync(join(dir, 'key.1.tmp'), old, old);
    assert.deepEqual(await sweepTemps(dir, '.tmp', Date.now()), ['key.1.tmp']);
    assert.deepEqual(readdirSync(dir).sort(), ['key', 'key.2.tmp']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a move to another disk leaves one whole copy, and a failed one leaves the old', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mbrd-atomic-'));
  try {
    const from = join(dir, 'a.mbrd'), to = join(dir, 'b.mbrd');
    writeFileSync(from, 'board');
    const old = new Date(2020, 0, 1);
    utimesSync(from, old, old);
    await copyAway(from, to);
    assert.deepEqual(readdirSync(dir), ['b.mbrd']);
    assert.equal(readFileSync(to, 'utf8'), 'board');
    assert.equal(statSync(to).mtimeMs, old.getTime(), 'the same age as before');

    mkdirSync(join(dir, 'copies'));
    writeFileSync(join(dir, 'copies', 'one'), '1');
    await assert.rejects(copyAway(to, join(dir, 'copies')), 'a file cannot replace a folder');
    assert.equal(readFileSync(to, 'utf8'), 'board');
    assert.deepEqual(readdirSync(dir).sort(), ['b.mbrd', 'copies'], 'and no half copy is left');

    await copyAway(join(dir, 'copies'), join(dir, 'moved'));
    assert.deepEqual(readdirSync(join(dir, 'moved')), ['one'], 'a folder goes with what is in it');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a store value that could not be deleted says so', () => {
  // Read as text: store.ts needs Electron.
  const store = readFileSync(join(DESKTOP, 'store.ts'), 'utf8');
  assert.match(store, /if \(err\.code !== 'ENOENT'\) throw err;/);
});

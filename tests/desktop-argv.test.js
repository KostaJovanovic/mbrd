// The boards a command line names (desktop/argv.mts). A second launch hands
// its argv to the running copy, whose own folder is somewhere else, so a
// relative path must be resolved against the launch's folder. Unresolved, the
// open failed, and the shelf kept the path relative.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { boardsIn, joinIn } from '../desktop/argv.mts';

const cwd = resolve('/home/someone/Desktop');

test('a relative board is named from the launch\'s folder', () => {
  assert.deepEqual(boardsIn(['mbrd', 'Summer.mbrd'], cwd), [resolve(cwd, 'Summer.mbrd')]);
  assert.deepEqual(boardsIn(['mbrd', 'sub/../A.MBRD'], cwd), [resolve(cwd, 'A.MBRD')]);
});

test('an absolute board and a file URL keep their place', () => {
  const abs = resolve('/tmp/x.mbrd');
  assert.deepEqual(boardsIn([abs], cwd), [abs]);
  assert.deepEqual(boardsIn([pathToFileURL(abs).href], cwd), [abs]);
});

test('the website\'s transfer file is taken as a board is', () => {
  assert.deepEqual(boardsIn(['mbrd', 'mbrd transfer.mbrd_trnsfr'], cwd), [resolve(cwd, 'mbrd transfer.mbrd_trnsfr')]);
  assert.deepEqual(boardsIn(['x.mbrd_other', 'x.mbrd-tmp'], cwd), []);
});

test('flags and other files are not boards', () => {
  assert.deepEqual(boardsIn(['--inspect', '-x.mbrd', 'notes.txt', '.', '/usr/bin/mbrd'], cwd), []);
});

// Windows reads a URL with a host as a share (\\host\x.mbrd), which is a path.
test('a file URL on another host is skipped', { skip: process.platform === 'win32' }, () => {
  assert.deepEqual(boardsIn(['file://remote-host/x.mbrd'], cwd), []);
});

test('a link to a shared board is taken whole or not at all', () => {
  const room = 'ab12'.repeat(8), key = 'Ab-_'.repeat(5) + 'xY';
  assert.equal(joinIn(['mbrd.exe', '--flag', `mbrd://join/${room}.${key}`]), `#join=${room}.${key}`);
  assert.equal(joinIn([`mbrd://join/${room}.${key}/`]), `#join=${room}.${key}`);
  for (const bad of [`mbrd://join/${room}`, `mbrd://join/${room}.${key}x`, `mbrd://join/${room}.${key}?a=b`, `mbrd://open/${room}.${key}`, `https://mbrd.app/#join=${room}.${key}`]) assert.equal(joinIn([bad]), null);
  assert.deepEqual(boardsIn([`mbrd://join/${room}.${key}`], cwd), []);
});

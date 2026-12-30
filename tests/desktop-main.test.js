// desktop/main.ts, read as text: no test here can start Electron's main process.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';

const main = readFileSync(join(import.meta.dirname, '..', 'desktop', 'main.ts'), 'utf8');

test('a file opened on macOS with no window open makes one', () => {
  const handler = /app\.on\('open-file', [\s\S]*?\n {2}\}\);/.exec(main);
  assert.ok(handler, 'no open-file handler');
  assert.match(handler[0], /handOver\(\[path\]\);/);
  // Not before the start's own window, or there would be two.
  assert.match(handler[0], /if \(started && !quitting && !current\(\)\) createWindow\(\);/);
  assert.match(main, /\n {4}createWindow\(\);\n {4}started = true;/);
});

test('Ctrl+R and View > Reload save the board before they reload it', () => {
  // The page saves when main asks, not on pagehide.
  const fn = /function reloadBoard\([\s\S]*?\n\}/.exec(main);
  assert.ok(fn, 'no reloadBoard');
  assert.match(fn[0], /mayLeave\(shell, [\s\S]*wc\.reload\(\)/);
  const bare = [...main.matchAll(/\bwc\.reload\(\)/g)].length;
  assert.equal(bare, 1, 'wc.reload() belongs in reloadBoard only, after the flush');
  assert.match(main, /reloadBoard\(shell\);\n {4}\}\);/);
  assert.match(main, /case 'reload': reloadBoard\(shell\)/);
});

test('a close asks only when the page says its last save failed, or that it is hosting',async () => {
  const source = [/function flushBoard\([\s\S]*?\n\}/, /async function mayLeave\([\s\S]*?\n\}/, /function holdCloseForFlush\([\s\S]*?\n\}/]
    .map(part => part.exec(main)?.[0] ?? assert.fail(`no ${part}`)).join('\n');
  // `page` answers the flush; `person` is the button pressed.
  const close = async ({ page, person = 0, crashed = false }) => {
    const ipcMain = new EventEmitter();
    const board = Object.assign(new EventEmitter(), {
      isCrashed: () => crashed, isDestroyed: () => false,
      send() { page(ipcMain, board); },
    });
    const seen = { asked: 0, closed: 0 };
    const win = Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      close() {
        let held = false;
        win.emit('close', { preventDefault() { held = true; } });
        if (!held) seen.closed++;
      },
    });
    const dialog = { showMessageBox: async () => { seen.asked++; return { response: person }; } };
    new Function('ipcMain', 'dialog', 'log', 'closePanel', 'app', 'quitting',
      `${stripTypeScriptTypes(source)}\nreturn holdCloseForFlush;`)(ipcMain, dialog, () => {}, () => {}, {}, false)({ win, board });
    win.close();
    await new Promise(done => setTimeout(done));
    return { ...seen, win };
  };
  const says = saved => (ipc, board) => ipc.emit('app:close-now', { sender: board }, saved);
  const plain = ({ asked, closed }) => ({ asked, closed });
  assert.deepEqual(plain(await close({ page: says(true) })), { asked: 0, closed: 1 });
  assert.deepEqual(plain(await close({ page: says(false), person: 1 })), { asked: 1, closed: 1 });
  assert.deepEqual(plain(await close({ page: says(false), person: 0 })), { asked: 1, closed: 0 });
  // Saved, and other people have it open.
  assert.deepEqual(plain(await close({ page: says('hosting'), person: 0 })), { asked: 1, closed: 0 });
  assert.deepEqual(plain(await close({ page: says('hosting'), person: 1 })), { asked: 1, closed: 1 });
  assert.deepEqual(plain(await close({ page: () => {}, crashed: true })), { asked: 0, closed: 1 });
  assert.deepEqual(plain(await close({ page: (_ipc, board) => board.emit('render-process-gone') })), { asked: 0, closed: 1 });
});

test('a window lets go of a board it left, and not of one it is loading', () => {
  const source = [/const fold = .*/, /const claimed = .*/, /const showing = [\s\S]*?;\n/, /function showDocument\([\s\S]*?\n\}/]
    .map(part => part.exec(main)?.[0] ?? assert.fail(`no ${part}`)).join('\n');
  const win = { setTitle() {} };
  const a = { win, bar: { send() {} }, path: '', shown: null };
  const b = { win, bar: { send() {} }, path: '', shown: null };
  const { showing, showDocument } = new Function('shells', 'recent', 'isMac',
    `${stripTypeScriptTypes(source)}\nreturn { showing, showDocument };`)([a, b], { noteRecent() {} }, false);
  showDocument(a, { title: 'Trip', path: '/Trip.mbrd' });
  assert.equal(showing('/Trip.mbrd', b), a);
  // New Board: no file yet. Its last one is kept for a crash only.
  showDocument(a, { title: 'Untitled board', path: null });
  assert.equal(showing('/Trip.mbrd', b), undefined);
  assert.equal(a.path, '/Trip.mbrd');
  // A page that has just loaded says "no file" before it opens one.
  a.shown = null;
  showDocument(a, { title: 'Untitled board', path: null });
  assert.equal(showing('/Trip.mbrd', b), a);
});

test('a refused link leaves the page loaded, and a taken board belongs to one window', () => {
  // A refused navigation still starts, so files the OS hands over would wait for ever.
  const refused = /if \(!isBoardUrl\(url\)\) \{[\s\S]*?\n {4}\}/.exec(main)?.[0] ?? '';
  assert.match(refused, /shell\.loaded = wasLoaded;\s*void deliver\(\);/);
  // Reloaded, a window claims its last board only if no other window took it.
  const mine = /ipcMain\.handle\('windows:mine',[\s\S]*?\n {2}\}\);/.exec(main)?.[0] ?? '';
  assert.match(mine, /if \(shell && !path\) shell\.shown = '';/);
});

test('the other windows are written before a wipe, never after it', () => {
  const clear = /ipcMain\.handle\('store:clear',[\s\S]*?\n {2}\}\);/.exec(main)?.[0] ?? '';
  assert.match(clear, /flushBoard[\s\S]*return store\.clear/);
  assert.doesNotMatch(/ipcMain\.on\('app:relaunch',[\s\S]*?\n {2}\}\);/.exec(main)[0], /flushBoard/);
});

test('a portable copy takes its data folder before the one-copy lock, which is per folder', () => {
  const claim = main.indexOf('\nclaimPortableData();');
  assert.ok(claim > 0 && claim < main.indexOf('app.requestSingleInstanceLock()'));
});

test('the portable fallback note names the boards folder chooseFolder() picked', () => {
  // chooseFolder() can pick Documents/mbrd over the data folder.
  const chosen = main.indexOf('boards.chooseFolder(inData, portableData)');
  // An assignment, not the `let` that declares it empty.
  const writes = [...main.matchAll(/\n\s+startupNote = /g)];
  assert.equal(writes.length, 1);
  const noted = writes[0].index;
  assert.ok(chosen > 0 && noted > chosen, 'the note is written after the folder is chosen');
  assert.match(main.slice(noted, noted + 200), /boardsFolder/);
});

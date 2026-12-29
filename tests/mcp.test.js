// The way in for AI apps, without Electron: what the protocol answers to old and
// new clients, what a call may carry, which files it may name, and one call as
// one undo step. What each tool does to a board needs the real app.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { openSession, lineReader } from '../desktop/mcp-protocol.mts';
import { readable, writable } from '../desktop/mcp-paths.mts';
import { TOOLS, LAYOUTS, ORDERS, STICKER_NAMES, checkArgs, pathsToRead, toolNamed } from '../web/assets/js/platform/mcp-tools.ts';
import { initMcp, toolNames } from '../web/assets/js/ui/mcp.ts';
import { initAppearanceControls } from '../web/assets/js/ui/appearance-controls.ts';
import { cloudProviders } from '../web/assets/js/storage/cloud/cloud.ts';
import { keepAll, setKeepAll } from '../web/assets/js/storage/cloud/sync.ts';
import { ARRANGEMENTS, SORTS } from '../web/assets/js/arrange/arrangements.ts';
import { STICKERS } from '../web/assets/js/stickers/catalogue.ts';
import { connMeta, TRASH_LIMIT } from '../web/assets/js/board-model.ts';
import { setStoreBackend } from '../web/assets/js/storage/idb.ts';
import { libraryIndex, putLibraryBoard } from '../web/assets/js/storage/library.ts';
import { memoryStore } from './helpers.js';
import { lineMeta } from '../web/assets/js/ui/mcp-cards.ts';
import {
  addItems, asOneStep, board, loadBoard, redo, renameItem, timelineSteps, undo, addConnections, lastCommand,
  commit, serializeBoard, setTour, timelineStale,
} from '../web/assets/js/state.ts';

const META = 'io.modelcontextprotocol/';
const modern = (more = {}) => ({ _meta: { [`${META}protocolVersion`]: '2026-07-28', [`${META}clientCapabilities`]: {} }, ...more });

/** A session whose calls are answered by `call`; `ask` resolves with the reply. */
function talk(call = async () => ({ content: [] })) {
  const sent = [];
  const line = openSession({ version: '1.2.3', send: m => sent.push(m), call });
  let id = 0;
  const say = message => line(JSON.stringify({ jsonrpc: '2.0', ...message }));
  return {
    sent, line, say,
    async ask(method, params) {
      const mine = ++id;
      say({ id: mine, method, params });
      for (let i = 0; i < 20 && !sent.some(m => m.id === mine); i++) await new Promise(setImmediate);
      return sent.find(m => m.id === mine);
    },
  };
}

test('an older client is answered in its own version, with no newer fields', async () => {
  const s = talk();
  const hello = await s.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } });
  assert.equal(hello.result.protocolVersion, '2025-06-18');
  assert.equal(hello.result.serverInfo.version, '1.2.3');
  s.say({ method: 'notifications/initialized' });
  const list = await s.ask('tools/list', {});
  assert.deepEqual(Object.keys(list.result), ['tools']);
  assert.equal((await s.ask('initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion, '2025-11-25');
  assert.equal(s.sent.length, 3, 'a notification was answered');
});

test('a 2026-07-28 client is served with no handshake', async () => {
  const s = talk(async () => ({ content: [{ type: 'text', text: 'hi' }] }));
  const found = await s.ask('server/discover', modern());
  assert.equal(found.result.resultType, 'complete');
  assert.ok(found.result.supportedVersions.includes('2026-07-28'));
  assert.equal(found.result._meta[`${META}serverInfo`].name, 'mbrd');
  const got = await s.ask('tools/call', modern({ name: 'list_boards', arguments: {} }));
  assert.equal(got.result.content[0].text, 'hi');
  assert.equal(got.result.resultType, 'complete');
  const far = await s.ask('tools/list', { _meta: { [`${META}protocolVersion`]: '2031-01-01', [`${META}clientCapabilities`]: {} } });
  assert.equal(far.error.code, -32022);
  assert.equal(far.error.data.requested, '2031-01-01');
  assert.equal((await s.ask('tools/list', { _meta: { [`${META}protocolVersion`]: '2026-07-28' } })).error.code, -32602);
});

test('a bad call never reaches the board, and says what to fix', async () => {
  let calls = 0;
  const s = talk(async () => { calls++; return { content: [] }; });
  assert.equal((await s.ask('tools/call', { name: 'format_disk' })).error.code, -32602);
  assert.equal((await s.ask('nope', {})).error.code, -32601);
  const wrong = await s.ask('tools/call', { name: 'delete_cards', arguments: { ids: ['a'], force: true } });
  assert.equal(wrong.result.isError, true);
  assert.match(wrong.result.content[0].text, /force is not something this tool takes/);
  s.line('{oops');
  assert.equal(s.sent.at(-1).error.code, -32700);
  assert.equal(calls, 0);
});

test('a cancelled call is stopped and not answered', async () => {
  let stopped = false;
  const s = talk((_tool, _args, signal) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => { stopped = true; reject(new Error('cancelled')); });
  }));
  s.say({ id: 'c1', method: 'tools/call', params: { name: 'list_boards', arguments: {} } });
  await new Promise(setImmediate);
  s.say({ method: 'notifications/cancelled', params: { requestId: 'c1' } });
  await new Promise(setImmediate);
  assert.ok(stopped);
  assert.deepEqual(s.sent, []);
});

test('a call cancelled while mbrd starts never reaches the board', { timeout: 20_000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mbrd-link-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  // mcp-link.ts with a stand-in for Electron.
  globalThis.fakeElectron = {
    ipcMain: Object.assign(new EventEmitter(), { handlers: {}, handle(name, fn) { this.handlers[name] = fn; } }),
    app: Object.assign(new EventEmitter(), { getPath: () => dir, getAppPath: () => dir, commandLine: { hasSwitch: () => false } }),
  };
  const hooks = registerHooks({
    resolve: (spec, ctx, next) => (spec === 'electron' ? { url: 'data:text/javascript,'
      + 'export const { app, ipcMain } = globalThis.fakeElectron; export const dialog = {}, BrowserWindow = {};', shortCircuit: true } : next(spec, ctx)),
  });
  const { initLink } = await import('../desktop/mcp-link.ts');
  hooks.deregister();
  const { app, ipcMain } = globalThis.fakeElectron;
  t.after(() => { app.emit('will-quit'); delete globalThis.fakeElectron; });
  const calls = [];
  const board = { send: (channel, call) => { if (channel === 'mcp:call') calls.push(call); } };
  initLink({ board: () => board, isBoard: () => true, window: () => null, show() {} });
  globalThis.__dirname = dir;
  t.after(() => delete globalThis.__dirname);
  ipcMain.handlers['mcp:allow']({ sender: board }, true);
  let state;
  while (!state?.pipe) { await new Promise(setImmediate); state = JSON.parse(await readFile(join(dir, 'mcp.json'), 'utf8').catch(() => '{}')); }
  const socket = connect(state.pipe);
  t.after(() => socket.destroy());
  const say = message => socket.write(`${JSON.stringify(message)}\n`);
  const answers = new Map();
  socket.setEncoding('utf8').on('data', lineReader(line => { const m = JSON.parse(line); answers.set(m.id, m.answer); }));
  say({ token: state.token });
  say({ id: 1, tool: 'list_boards', args: {} });
  say({ cancel: 1 });
  say({ id: 2, tool: 'read_history', args: {} });
  // Answered at once, so all before it was read.
  say({ id: 3, tool: 'nothing', args: {} });
  while (!answers.has(3)) await new Promise(setImmediate);
  ipcMain.emit('mcp:ready', { sender: board });
  while (!answers.has(1)) await new Promise(setImmediate);
  assert.equal(answers.get(1).isError, true);
  assert.deepEqual(calls.map(c => c.tool), ['read_history']);
});

test('lines come whole out of any chunks', () => {
  const got = [];
  const read = lineReader(l => got.push(l));
  for (const chunk of ['{"a"', ':1}\n{"b":2}\n{', '"c":3}', '\n']) assert.equal(read(chunk), true);
  assert.deepEqual(got, ['{"a":1}', '{"b":2}', '{"c":3}']);
});

test('the tools on the list are the tools the app has', () => {
  assert.deepEqual(TOOLS.map(t => t.name).sort(), toolNames().sort());
  assert.deepEqual(LAYOUTS, ARRANGEMENTS.map(a => a.id));
  assert.deepEqual(ORDERS, SORTS.map(s => s.id || 'nothing'));
  assert.deepEqual(STICKER_NAMES, STICKERS.map(s => s.name));
});

// The maintainer's rule: a person approves what is destructive. This list may
// grow, and nothing leaves it without them.
test('what cannot be undone, or leaves the computer, is marked as asking the person', () => {
  const asks = TOOLS.filter(t => t.annotations.destructiveHint);
  assert.deepEqual(asks.map(t => t.name).sort(),
    ['cloud', 'delete_board', 'delete_history', 'empty_bin', 'optimize_board']);
  for (const t of asks) assert.match(t.description, /approves/);
});

test('arguments are held to the schema', () => {
  const add = toolNamed('add_cards').inputSchema;
  assert.equal(checkArgs(add, { cards: [{ text: 'hello', x: 1.5, y: 0 }] }), '');
  assert.match(checkArgs(add, {}), /cards is missing/);
  assert.match(checkArgs(add, { cards: [] }), /empty/);
  assert.match(checkArgs(add, { cards: [{ text: 3 }] }), /cards\[0\]\.text should be a string, not number/);
  assert.match(checkArgs(add, { cards: [{ sticker: 'Kraken' }] }), /should be one of: Star/);
  assert.match(checkArgs(add, { cards: [{ hex: '#fff', tint: 1.5 }] }), /whole number/);
  assert.match(checkArgs(add, JSON.parse('{"cards":[{"text":"a","__proto__":{}}]}')), /not something this tool takes/);
  assert.match(checkArgs(add, null), /should be an object/);
  assert.deepEqual(pathsToRead('add_cards', { cards: [{ path: '/a.png' }, { path: '/a.png' }, { text: 'x' }] }), ['/a.png']);
  assert.deepEqual(pathsToRead('export_board', { path: '/a.pdf' }), []);
});

test('every word for a line is one the board keeps', () => {
  const { properties } = toolNamed('connect_cards').inputSchema.properties.connections.items;
  for (const key of ['style', 'color', 'weight']) {
    // The first of each is the default, which the model leaves out.
    for (const v of properties[key].enum.slice(1)) assert.equal(connMeta(lineMeta({ [key]: v }))?.[key] ?? 'default', v === 'normal' ? 'default' : v);
  }
  assert.equal(connMeta(lineMeta({ arrow: 'to' })).dir, 'fwd');
});

test('an AI app can name a picture, and nothing hidden, foreign or secret', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mbrd-mcp-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, '.ssh'));
  for (const name of ['a.png', 'b.mbrd', 'c.pem', '.ssh/d.txt', 'e.qqqq']) await writeFile(join(dir, name), 'x');
  const no = (path, want = 'card') => assert.rejects(readable(path, want), Error, path);

  assert.match(await readable(join(dir, 'a.png'), 'card'), /a\.png$/);
  assert.match(await readable(join(dir, 'b.mbrd'), 'board'), /b\.mbrd$/);
  await no(join(dir, 'b.mbrd'));
  await no(join(dir, 'a.png'), 'board');
  await no(join(dir, 'c.pem'));
  await no(join(dir, 'e.qqqq'));
  await no(join(dir, '.ssh', 'd.txt'));
  await no(join(dir, 'missing.png'));
  await no('a.png');
  for (const path of ['\\\\server\\share\\a.png', '\\\\?\\C:\\a.png', '//server/a.png', 'C:a.png', 'C:\\a.png:hidden.png']) {
    await assert.rejects(readable(path, 'card', 'win32'), /full path/, path);
  }

  await writeFile(join(dir, 'old.pdf'), 'x');
  assert.equal((await writable(join(dir, 'new.pdf'), 'pdf')).exists, false);
  assert.equal((await writable(join(dir, 'old.pdf'), 'pdf')).exists, true);
  await assert.rejects(writable(join(dir, 'new.exe'), 'pdf'), /should end in/);
  await assert.rejects(writable(join(dir, 'nowhere', 'new.pdf'), 'pdf'), /no folder/);
  await assert.rejects(writable(join(dir, '.ssh', 'new.pdf'), 'pdf'), /hidden/);
});

/** The page's half with a person who presses `press` at every question. */
function askedPerson(t, press, cmds = {}) {
  const asked = [], elements = new Map();
  const element = id => {
    if (!elements.has(id)) {
      elements.set(id, Object.assign(new EventTarget(), {
        id, open: false, dataset: {}, classList: { toggle() {} }, removeAttribute() {}, focus() {},
        replaceChildren(frag) { this.words = frag.words; },
        showModal() {
          this.open = true;
          asked.push(`${element('ask-title').words}: ${element('ask-body').words}`);
          setImmediate(() => element(press).dispatchEvent(new Event('click')));
        },
        close() { this.open = false; this.dispatchEvent(new Event('close')); },
      }));
    }
    return elements.get(id);
  };
  const { document, matchMedia, getComputedStyle } = globalThis;
  t.after(() => Object.assign(globalThis, { document, matchMedia, getComputedStyle }));
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
  globalThis.document = {
    getElementById: id => (id === 'ask' || id.startsWith('ask-') ? element(id) : null),
    createDocumentFragment: () => ({ words: '', append(part) { this.words += part.textContent ?? part; } }),
    createElement: () => ({}), querySelectorAll: () => [], documentElement: { style: {}, dataset: {} },
  };
  let call;
  initMcp({ link: { onCall: fn => { call = fn; }, onCancel() {}, attention() {} }, vp: { centreWorld: () => ({ x: 0, y: 0 }) }, cmds, started: Promise.resolve() });
  let id = 0;
  return { asked, run: (tool, args, more) => call({ id: String(++id), tool, args, files: {}, ...more }) };
}

test('turning on "Keep all boards in Drive" waits for the person', async t => {
  const [drive] = cloudProviders();
  const was = drive.signedIn, prefs = new Map();
  globalThis.localStorage = { getItem: k => prefs.get(k) ?? null, setItem: (k, v) => { prefs.set(k, v); } };
  t.after(() => { drive.signedIn = was; delete globalThis.localStorage; });
  drive.signedIn = () => true;
  loadBoard({ title: 'Mine', items: [] });
  setKeepAll(false);
  const no = askedPerson(t, 'ask-cancel');
  initAppearanceControls({ CONTROLS: [] });
  const turnOn = { changes: [{ id: 'opt-cloud-all', value: 'true' }] };
  assert.equal((await no.run('change_settings', turnOn)).isError, true);
  assert.equal(no.asked.length, 1);
  assert.match(no.asked[0], /keep all your boards in Google Drive/);
  assert.equal(keepAll(), false);
  const yes = askedPerson(t, 'ask-go');
  assert.ok(!(await yes.run('change_settings', turnOn)).isError);
  assert.equal(yes.asked.length, 1);
  assert.equal(keepAll(), true);
});

test('the question before an undo says how many steps it takes back', async t => {
  loadBoard({ title: 'Undo', items: [] });
  for (const n of [1, 2, 3]) addItems([{ type: 'note', w: 160, h: 160, x: n * 400, y: 0, meta: { text: `n${n}` } }], `Add ${n}`);
  const { asked, run } = askedPerson(t, 'ask-go');
  await run('undo', { steps: 1 });
  assert.match(asked[0], /undo your work: The next step/);
  await run('undo', { steps: 50 });
  assert.match(asked[1], /It takes back 2 steps\. The next step/);
  assert.equal(asked.length, 2);
  assert.equal(board.items.filter(it => it.type === 'note').length, 0);
});

test('every question to the person is asked, and a no changes nothing', async t => {
  setStoreBackend(memoryStore());
  t.after(() => setStoreBackend(null));
  await putLibraryBoard('brd-other', new Blob(['x']), { title: 'Other', at: 1 });
  const note = (id, x = 0) => ({ id, type: 'note', x, y: 0, w: 160, h: 160, z: 2, meta: { text: id } });
  const held = Array.from({ length: TRASH_LIMIT - 1 }, (_, i) => ({ item: note(`old${i}`), at: i }));
  const add = () => addItems([{ type: 'note', w: 160, h: 160, x: 0, y: 900, meta: { text: 'mine' } }], 'Add note');
  const cases = [
    { tool: 'delete_board', args: { id: 'brd-other' }, says: /delete “Other”/ },
    // One picture, and the two notes stuck to it go with it.
    { tool: 'delete_cards', args: { ids: ['host'] }, says: /the 2 oldest cards in it are deleted for good/,
      doc: { items: [{ ...note('host'), type: 'image', w: 900, h: 900, z: 1, meta: {} }, note('a', -200), note('b', 200)], trash: held } },
    { tool: 'empty_bin', args: {}, says: /empty the bin/, doc: { items: [], trash: held } },
    { tool: 'undo', args: {}, says: /undo your work/, before: add },
    { tool: 'delete_history', args: {}, says: /history/, before: add },
    { tool: 'export_board', args: { format: 'mbrd', path: '/old.mbrd' }, exists: true, says: /write over a file/ },
    { tool: 'cloud', args: { action: 'share_link' }, says: /share this board/ },
    { tool: 'cloud', args: { action: 'sync' }, says: /send this board to Google Drive/ },
    { tool: 'cloud', args: { action: 'sync_now' }, says: /send this board to Google Drive/ },
  ];
  const source = await readFile(new URL('../web/assets/js/ui/mcp.ts', import.meta.url), 'utf8');
  // sync and sync_now share one question, and "Keep all boards in Drive" has a test of its own.
  assert.equal(source.match(/\bapprove\('|\bapprove\(`/g).length, cases.length, 'a question with no case here');
  for (const { tool, args, says, doc, before, exists } of cases) {
    loadBoard({ title: 'Mine', items: [], ...doc });
    before?.();
    const did = [];
    const { asked, run } = askedPerson(t, 'ask-cancel', new Proxy({}, { get: (_, name) => async () => { did.push(name); } }));
    const state = async () => JSON.stringify([serializeBoard(), await libraryIndex()]);
    const was = await state();
    const answer = await run(tool, args, { exists });
    assert.equal(asked.length, 1, `${tool} did not ask`);
    assert.match(asked[0], says);
    assert.equal(answer.isError, true, tool);
    assert.equal(await state(), was, `${tool} changed something`);
    assert.deepEqual(did, [], tool);
    assert.equal(answer.file, undefined);
  }
});

test('a change by hand after an AI\'s does not become the AI\'s to undo', async t => {
  loadBoard({ title: 'Tour', items: [{ id: 'a', type: 'note', x: 0, y: 0, w: 160, h: 160, z: 1, meta: { text: 'a' } }] });
  const { asked, run } = askedPerson(t, 'ask-cancel');
  assert.ok(!(await run('set_tour', { stops: [{ cards: ['a'] }] })).isError);
  commit('Clear the tour', () => setTour([]), () => {});
  assert.equal((await run('undo', {})).isError, true);
  assert.equal(asked.length, 1);
});

test('what a person does while a call reads files stays theirs', async t => {
  loadBoard({ title: 'Both', items: [] });
  const { asked, run } = askedPerson(t, 'ask-cancel');
  const call = run('add_cards', { cards: [{ document: 'words', name: 'By the AI', x: 0, y: 0 }] });
  // The file is still being read.
  await Promise.resolve();
  addItems([{ type: 'note', w: 160, h: 160, x: 900, y: 0, meta: { text: 'mine' } }], 'Add note');
  assert.ok(!(await call).isError);
  const { steps } = JSON.parse((await run('read_history', {})).content[0].text);
  assert.deepEqual(steps.map(s => !!s.by_ai), [true, false], 'one step of each, the newest first');
  assert.ok(!(await run('undo', {})).isError, 'its own it takes back unasked');
  assert.equal(asked.length, 0);
  assert.equal((await run('undo', {})).isError, true);
  assert.equal(asked.length, 1);
  assert.ok(board.items.some(it => it.meta.text === 'mine'));
});

test('go_to_step refuses a history that does not match the board', async t => {
  loadBoard({ title: 'Stale', items: [] });
  addItems([{ type: 'note', w: 160, h: 160, x: 0, y: 0, meta: { text: 'known' } }], 'Add note');
  const doc = serializeBoard();
  doc.items = [...doc.items, { ...doc.items.find(it => it.type === 'note'), id: 'unseen', x: 900 }];
  loadBoard(doc);
  assert.equal(timelineStale(), true);
  const { run } = askedPerson(t, 'ask-cancel');
  assert.match((await run('go_to_step', { step: 0 })).content[0].text, /does not match/);
  assert.ok(board.items.some(it => it.id === 'unseen'));
});

test('one call is one undo step and one step of the history', () => {
  loadBoard({ title: 'One step', items: [] });
  addItems([{ type: 'note', w: 160, h: 160, x: 0, y: 0, meta: { text: 'mine' } }], 'Add note');
  const mine = board.items.at(-1).id;
  const steps = timelineSteps().length;

  const [a, b] = asOneStep('AI: add 2 cards', () => {
    const made = addItems([1, 2].map(n => ({ type: 'note', w: 160, h: 160, x: n * 400, y: 0, meta: { text: `n${n}` } })));
    renameItem(made[0].id, 'renamed');
    addConnections([[made[0].id, made[1].id]]);
    return made;
  });
  const after = JSON.stringify(board.items);
  assert.equal(timelineSteps().length, steps + 1);
  assert.equal(timelineSteps().at(-1).label, 'AI: add 2 cards');

  undo();
  assert.deepEqual(board.items.filter(it => it.type === 'note').map(it => it.id), [mine], 'the person\'s own card went too');
  assert.equal(board.connections.length, 0);
  redo();
  assert.equal(JSON.stringify(board.items), after);
  assert.equal(board.connections.length, 1);
  assert.ok(a.id && b.id);

  // A command that landed before the work began is taken in, and one before it is not.
  const landed = (addItems([{ type: 'note', w: 160, h: 160, x: 0, y: 900, meta: { text: 'file' } }]), lastCommand());
  asOneStep('AI: add 1 card', () => renameItem(board.items.at(-1).id, 'from a file'), [landed]);
  undo();
  assert.equal(JSON.stringify(board.items), after);
  // Two of them with an edit by hand between: only what is above the edit is taken in.
  const land = text => (addItems([{ type: 'note', w: 160, h: 160, x: 0, y: 900, meta: { text } }]), lastCommand());
  const photos = land('photographs');
  renameItem(mine, 'by hand');
  asOneStep('AI: add 2 cards', () => renameItem(board.items.at(-1).id, 'from a file'), [photos, land('the rest')]);
  undo();
  assert.equal(board.items.find(it => it.id === mine).name, 'by hand', 'the person\'s edit went with the AI\'s');
  assert.ok(board.items.some(it => it.meta.text === 'photographs'));
  undo();
  undo();
  assert.equal(JSON.stringify(board.items), after);
  // Nothing done is nothing recorded.
  const at = lastCommand();
  asOneStep('AI: nothing', () => {});
  assert.equal(lastCommand(), at);
});

// What a guest with a changed copy of the app can and cannot do to the owner's
// board: the owner's side of live/host.ts for real, with the connection faked.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import { addItems, board, byId, enterBoard, leaveBoard, loadBoard, newChildBoard, removeItems, serializeBoard, setBoardMode } from '../web/assets/js/state.ts';
import { childDoc } from '../web/assets/js/board-tree.ts';
import { normalizeBoard } from '../web/assets/js/board-schema.ts';
import { MAX_ITEMS, TRASH_LIMIT } from '../web/assets/js/board-model.ts';
import { getAsset } from '../web/assets/js/storage/assets.ts';
import { packBoard } from '../web/assets/js/storage/mbrd.ts';
import { newKeys, readKeys, startHost } from '../web/assets/js/live/host.ts';
import { joinBoard } from '../web/assets/js/live/guest.ts';
import { roomOf, seal, unseal } from '../web/assets/js/live/crypt.ts';
import { commentsIn } from '../web/assets/js/live/levels.ts';
import { allow } from '../web/assets/js/live/rules.ts';
import { LIVE_VERSION, MAX_PEOPLE, parse, readLines } from '../web/assets/js/live/protocol.ts';
import { normalizeThread } from '../web/assets/js/comment-model.ts';
import { note } from './state-fixtures.js';

const sleep = ms => new Promise(done => setTimeout(done, ms));
/** Until `ready()`, and what it answered. */
async function until(ready) {
  for (let i = 0; i < 200; i++) { const got = await ready(); if (got) return got; await sleep(10); }
  throw new Error('it never came');
}

globalThis.window ??= globalThis;
globalThis.location ??= { protocol: 'http:', hostname: 'localhost', host: 'localhost' };
globalThis.document ??= { baseURI: new URL('../web/', import.meta.url).href, querySelector: () => null };
class Socket {
  static OPEN = 1;
  readyState = 1;
  out = [];
  constructor() { Socket.last = this; }
  send(text) { this.out.push(text); }
  close() { this.readyState = 3; }
}
globalThis.WebSocket = Socket;
class Channel extends EventTarget {
  readyState = 'open';
  bufferedAmount = 0;
  out = [];
  send(what) { this.out.push(what); }
}
class Peer {
  static all = [];
  chans = {};
  constructor() { Peer.all.push(this); }
  createDataChannel(name) { return this.chans[name] = new Channel(); }
  async setLocalDescription() { this.localDescription = { sdp: 'x' }; }
  async setRemoteDescription() {}
  async addIceCandidate() {}
  close() { this.closed = true; }
}
globalThis.RTCPeerConnection = Peer;

const heardOn = chan => {
  const all = [];
  let held = '';
  for (const part of chan.out) { held += part.slice(1); if (part[0] === '0') { all.push(JSON.parse(held)); held = ''; } }
  return all;
};
const sayOn = (chan, text) => { for (let i = 0; i < text.length; i += 15_000) chan.onmessage({ data: (i + 15_000 < text.length ? '1' : '0') + text.slice(i, i + 15_000) }); };

/** Host the board on screen. Answers how to knock, and to come in, as somebody. */
async function hosting(t, on = {}) {
  const keys = newKeys(), asked = [];
  const host = await startHost('Kosta', keys, {
    ask: async (name, _signal, role) => { asked.push([name, role]); return true; }, big: async () => true,
    changed() {}, pointer() {}, picked() {}, worn() {}, chat() {}, keep() {}, replaced() {}, ...on,
  });
  t.after(() => host.stop());
  let door = 0;
  const knock = async (who, { name = 'Ben', role = 'edit', tab = 1, from = `door${++door}` } = {}) => {
    const room = await roomOf(keys.hosting), ws = Socket.last, n = Peer.all.length, was = ws.out.length;
    ws.onmessage({ data: JSON.stringify({ from, m: await seal(keys[role], room, 'in', { t: 'knock', v: LIVE_VERSION, who, name, tab }) }) });
    /** The first thing said back at the door. */
    const answer = () => until(async () => {
      const mine = ws.out.slice(was).map(text => JSON.parse(text)).find(said => said.to === from);
      return mine && unseal(keys[role], room, 'out', mine.m);
    });
    return { n, answer };
  };
  const join = async (who, how) => {
    const { n } = await knock(who, how), pc = await until(() => Peer.all[n]);
    pc.chans.say.onopen();
    await sleep(0);
    const guest = {
      pc, say: said => sayOn(pc.chans.say, typeof said === 'string' ? said : JSON.stringify(said)), heard: () => heardOn(pc.chans.say),
      edit: (delta, at = '') => guest.say({ t: 'edit', n: 1, at, delta }),
      add: (id, card, at) => guest.edit({ items: { changed: { [id]: [null, JSON.stringify({ id, ...card })] } }, desktop: { changed: { [id]: [null, place(id)] } } }, at),
      async file(bytes) {
        const hash = createHash('sha256').update(bytes).digest('hex');
        pc.chans.file.onmessage({ data: JSON.stringify({ as: [hash], size: bytes.length, mime: '', ext: '', name: '', full: true }) });
        pc.chans.file.onmessage({ data: new Uint8Array(bytes).buffer });
        await sleep(30);
        return !!getAsset(hash);
      },
    };
    return guest;
  };
  return { host, keys, asked, knock, join };
}
const place = id => JSON.stringify({ id, x: 0, y: 0, w: 100, h: 100, rot: 0, z: 1 });
const words = (text, meta = {}) => ({ type: 'note', name: '', asset: null, meta: { text, ...meta } });
const start = () => { setBoardMode('desktop'); loadBoard({ title: 'T', items: [] }); };
const ana = 'a'.repeat(32), ben = 'b'.repeat(32);

test('nobody becomes another person by the tag on their cards', async t => {
  start();
  const { join } = await hosting(t), her = await join(ana, { name: 'Ana' });
  her.add('c1', words('hers', { lock: true }));
  const { by } = byId('c1').meta;
  assert.ok(by && !ana.startsWith(by), 'the tag says nothing of who she is');
  const him = await join(by + 'f'.repeat(20));
  assert.notEqual(him.heard()[0].by, by);
  him.edit({ items: { changed: { c1: ['{}', null] } } });
  assert.ok(byId('c1'));
  her.say({ t: 'bye' });
  assert.equal((await join(ana)).heard()[0].by, by, 'and she is herself when she comes back');
});

test('a text opened before its card was locked takes no more letters', async t => {
  start();
  const Y = await import('../web/assets/vendor/yjs/yjs.mjs'), { join } = await hosting(t);
  const her = await join(ana), him = await join(ben);
  her.add('c1', words('hers'));
  const opened = await until(() => { him.say({ t: 'text', at: '', id: 'c1', open: true }); return him.heard().find(said => said.t === 'text' && said.up); });
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(opened.up, 'base64'));
  const from = JSON.stringify(words('hers')), to = JSON.stringify(words('hers', { lock: true }));
  her.edit({ items: { changed: { c1: [from, to] } } });
  assert.equal(byId('c1').meta.lock, true);
  doc.getText('t').insert(0, 'HACKED ');
  him.say({ t: 'text', at: '', id: 'c1', of: opened.whole, up: Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64') });
  await sleep(300);
  assert.ok(!byId('c1').meta.text.includes('HACKED'));
  assert.ok(him.heard().some(said => said.t === 'text' && said.none), 'and he is told, so that his editor goes on alone');
});

test('a guest cannot leave a board that will not save', async t => {
  start();
  const { join } = await hosting(t), him = await join(ben);
  const save = () => packBoard(serializeBoard(), { allowMissing: true });
  him.say({ t: 'child', id: 'kid', doc: { title: 'In', items: [{ id: 'q', type: 'image', meta: { thumb: 'nope' } }], comments: [{ id: 'k', x: 0, y: 0, said: [{ id: 's', by: '', name: 'Kosta', color: '#1f7a5c', at: 1e300, text: 'not me' }] }] } });
  him.add('b1', { type: 'board', name: 'In', asset: null, meta: { board: 'kid' } });
  assert.ok(byId('b1'));
  assert.deepEqual(commentsIn('kid'), [], 'and nobody else has said anything there');
  him.add('v', { type: 'image', name: 'v', asset: null, meta: { thumb: '../x' } }, 'kid');
  assert.ok(childDoc('kid').items.some(it => it.id === 'v'));
  him.say({ t: 'look', n: 2, at: 'kid', doc: { settings: { fonts: [{ hash: '../x', family: 'F' }] }, wallpaper: { asset: '../x' }, junk: 1 } });
  assert.ok(!('junk' in childDoc('kid')));
  await save();
  const deep = '['.repeat(20_000) + ']'.repeat(20_000);
  him.say(`{"t":"child","id":"deep","doc":{"title":"x","items":[],"junk":${deep}}}`);
  assert.equal(childDoc('deep'), undefined);
  him.edit({ items: { changed: { d1: [null, `{"id":"d1","type":"note","meta":{"junk":${deep}}}`] } } });
  assert.equal(byId('d1'), undefined);
  await save();
  assert.equal(parse('{"t":"beat"}').t, 'beat');
});

test('a guest fills the bin with their own cards and nobody else\'s goes', async t => {
  start();
  removeItems(addItems([note({ meta: { text: 'the owner\'s' } })]).map(it => it.id));
  const { join } = await hosting(t), him = await join(ben), kept = bin => bin.some(entry => entry.item.meta.text === 'the owner\'s');
  const ids = Array.from({ length: TRASH_LIMIT * 11 }, (_, i) => `f${i}`), changed = fn => ({ changed: Object.fromEntries(ids.map(id => [id, fn(id)])) });
  him.edit({ items: changed(id => [null, JSON.stringify({ id, ...words('x') })]), desktop: changed(id => [null, place(id)]) });
  assert.equal(board.items.filter(it => it.type === 'note').length, ids.length);
  him.edit({ items: changed(() => ['{}', null]), trash: changed(id => [null, JSON.stringify({ at: 1, item: { id } })]) });
  assert.equal(board.trash.length, TRASH_LIMIT + 1);
  assert.ok(kept(normalizeBoard(serializeBoard()).trash), 'when the board is opened again');
  removeItems(addItems([note()]).map(it => it.id));
  assert.ok(kept(board.trash), 'and when the owner bins one, alone again');
});

test('a card out of the bin is as it was, whoever takes it out', async t => {
  start();
  const { join } = await hosting(t), her = await join(ana), him = await join(ben);
  her.add('c1', words('hers'));
  him.edit({ items: { changed: { c1: ['{}', null] } } });
  assert.equal(board.trash.length, 1);
  him.add('c1', words('something she never said'));
  assert.equal(byId('c1').meta.text, 'hers');
});

test('a board goes into no board under it, and no card is made to open another', async t => {
  start();
  const { join } = await hosting(t), him = await join(ben), card = newChildBoard({ x: 0, y: 0 });
  enterBoard(card.meta.board);
  const under = newChildBoard({ x: 0, y: 0 }).meta.board;
  leaveBoard();
  him.say({ t: 'into', at: '', ids: [card.id], to: under });
  assert.ok(byId(card.id));
  him.edit({ items: { changed: { [card.id]: [JSON.stringify({ meta: { board: card.meta.board } }), JSON.stringify({ meta: { board: 'nowhere' } })] } } });
  assert.equal(byId(card.id).meta.board, card.meta.board);
  const [one] = addItems([note()]);
  him.say({ t: 'into', at: '', ids: [one.id], to: 'fresh', card: { id: 'gg', type: 'ghost', name: 'New', x: 0, y: 0, w: 9, h: 9, rot: 0, z: 1 } });
  assert.equal(byId('gg')?.type, 'board');
});

test('a locked card is not renamed from inside the board it opens', async t => {
  start();
  const { join } = await hosting(t), her = await join(ana), him = await join(ben);
  her.say({ t: 'child', id: 'kk', doc: { title: 'In', items: [] } });
  her.add('bb', { type: 'board', name: 'In', asset: null, meta: { board: 'kk', lock: true } });
  him.edit({ rest: { title: ['"In"', '"His"'] } }, 'kk');
  const { no, fix } = await until(() => him.heard().find(said => said.t === 'ack'));
  assert.equal(no, true);
  assert.deepEqual(fix.rest.title, ['"His"', '"In"'], 'and he is told what it is called');
  assert.equal(byId('bb').name, 'In');
});

test('a file is taken only when it was asked for, and no bigger than the owner was told', async t => {
  start();
  const { join } = await hosting(t), him = await join(ben), bytes = Buffer.alloc(3000, 1);
  assert.equal(await him.file(bytes), false);
  const big = Buffer.alloc(52 * 1024 * 1024, 2), hash = createHash('sha256').update(big).digest('hex');
  him.say({ t: 'big', hash, name: 'small.txt', size: 51 * 1024 * 1024 });
  await sleep(10);
  him.add('p', { type: 'file', name: 'p', asset: { hash }, meta: {} });
  assert.equal(await him.file(big), false);
  him.add('q', { type: 'file', name: 'q', asset: { hash: createHash('sha256').update(bytes).digest('hex') }, meta: {} });
  assert.equal(await him.file(bytes), true);
  him.pc.chans.file.out.length = 0;
  const look = await join('c'.repeat(32), { role: 'look' }), sent = () => look.pc.chans.file.out.filter(part => typeof part === 'string' && part.includes('"full":true')).length;
  for (let i = 0; i < 5; i++) look.say({ t: 'want', hashes: Array(1000).fill(createHash('sha256').update(bytes).digest('hex')) });
  await sleep(50);
  assert.equal(sent(), 1, 'and one is given once');
});

test('let in to look is not let in to edit, and one address asks once at a time', async t => {
  start();
  const { join, asked } = await hosting(t);
  await join(ana, { role: 'look' });
  await join(ana, { role: 'look', tab: 2 });
  assert.deepEqual(asked, [['Ben', 'look']], 'known by then');
  await join(ana, { role: 'edit', tab: 3 });
  assert.deepEqual(asked.at(-1), ['Ben', 'edit']);

  const waiting = [], other = await hosting(t, { ask: name => { waiting.push(name); return new Promise(() => {}); } });
  for (let i = 0; i < 20; i++) await other.knock(i.toString(16).padStart(32, '0'), { from: 'one' });
  await sleep(50);
  assert.equal(waiting.length, 1);
});

test('the owner makes an editor a viewer and back, and it holds whichever link they come by', async t => {
  start();
  const { host, join, asked, keys } = await hosting(t), her = await join(ana, { name: 'Ana' }), id = () => host.people()[1].id;
  her.add('c1', words('hers'));
  host.setRole(id(), 'look');
  assert.equal(host.people()[1].role, 'look');
  await until(() => her.heard().some(said => said.t === 'role' && said.role === 'look'));
  her.add('c2', words('on its way'));
  assert.ok(byId('c2'), 'what she did before she heard is taken');
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 3000 });
  her.add('c3', words('too late'));
  assert.equal(byId('c3'), undefined);
  t.mock.timers.reset();
  const fixed = await until(() => her.heard().find(said => said.t === 'ack' && said.fix?.items?.changed.c3));
  assert.equal(fixed.fix.items.changed.c3[1], null, 'and is taken off her screen');
  assert.deepEqual(readKeys(JSON.parse(JSON.stringify(keys))), keys);

  her.say({ t: 'bye' });
  const back = await join(ana, { name: 'Ana', tab: 2 });
  assert.equal(back.heard()[0].role, 'look', 'by the link to edit, too');
  assert.equal(asked.length, 1, 'without a question');
  host.setRole(id(), 'edit');
  back.say({ t: 'bye' });
  const again = await join(ana, { name: 'Ana', role: 'look', tab: 3 });
  assert.equal(again.heard()[0].role, 'edit', 'and the other way round');
  again.add('c4', words('hers again'));
  assert.ok(byId('c4'));
});

test('a full board says so, and of two pages of one guest the newer stays', async t => {
  start();
  const { join, knock } = await hosting(t);
  const old = await join(ana, { tab: 5 });
  const fresh = await join(ana, { tab: 6 });
  assert.equal(old.heard().at(-1).t, 'twice');
  assert.equal((await (await knock(ana, { tab: 5 })).answer()).t, 'twice', 'and does not come back');
  assert.ok(!fresh.pc.closed);
  for (let i = 1; i < MAX_PEOPLE; i++) await join(String(i).repeat(32));
  assert.deepEqual(await (await knock(ben)).answer(), { t: 'no', full: true });
});

test('after New link whoever is on the board is known on the new one, and nobody else is', async t => {
  start();
  const { host, join, asked, keys } = await hosting(t), her = await join(ana, { name: 'Ana' });
  her.add('c1', words('hers'));
  const { by } = byId('c1').meta, was = host.link('edit');
  await host.newLink();
  const said = her.heard().at(-1);
  assert.equal(`#join=${said.room}.${said.key}`, host.link('edit'));
  assert.notEqual(host.link('edit'), was);
  her.say({ t: 'me', who: 'd'.repeat(32) });
  assert.deepEqual(keys.known, [{ who: 'd'.repeat(32), by, role: 'edit' }]);
  assert.deepEqual(readKeys(JSON.parse(JSON.stringify(keys))), keys);
  her.say({ t: 'bye' });
  const back = await join('d'.repeat(32), { name: 'Ana' });
  assert.equal(back.heard()[0].by, by);
  assert.equal(asked.length, 1, 'without a question');
  host.remove(host.people()[1].id);
  await join('d'.repeat(32), { name: 'Ana' });
  assert.equal(asked.length, 2, 'but not once removed');
});

test('a guest takes the new link they are handed, and an older page stops for good', async () => {
  start();
  const states = [], links = [], key = 'k'.repeat(22), room = '1'.repeat(32);
  const guest = joinBoard(room, key, ana, 'Ana', {
    state: state => states.push(state), board() {}, people() {}, role() {}, refused() {}, big() {}, chat() {}, pointer() {}, picked() {}, worn() {},
    link: async (...at) => { links.push(at); return ben; },
  });
  const ws = Socket.last, n = Peer.all.length, note = async said => ws.onmessage({ data: JSON.stringify({ m: await seal(key, room, 'out', said) }) });
  await note({ t: 'come' });
  const { say } = (await until(() => Peer.all[n])).chans;
  sayOn(say, JSON.stringify({ t: 'link', room: '2'.repeat(32), key: 'n'.repeat(22) }));
  await sleep(10);
  assert.deepEqual(links, [['2'.repeat(32), 'n'.repeat(22)]]);
  assert.deepEqual(heardOn(say).find(said => said.t === 'me'), { t: 'me', who: ben });
  sayOn(say, JSON.stringify({ t: 'twice' }));
  assert.equal(states.at(-1), 'twice');
  guest.stop();
  assert.equal(Socket.last, ws, 'and knocks no more');
});

test('a large document is one person\'s at a time, and what another wrote while away goes beside it', async t => {
  start();
  const { join } = await hosting(t), her = await join(ana, { name: 'Ana' }), him = await join(ben, { name: 'Ben' });
  const file = c => ({ type: 'text', name: 'a.md', asset: { hash: c.repeat(64) }, meta: { ext: 'md' } });
  her.add('d1', file('1'));
  const turnOf = who => who.heard().filter(said => said.t === 'turn' && said.id === 'd1').at(-1);
  her.say({ t: 'turn', at: '', id: 'd1' });
  assert.deepEqual(await until(() => turnOf(her)), { t: 'turn', at: '', id: 'd1' });
  him.say({ t: 'turn', at: '', id: 'd1' });
  assert.equal((await until(() => turnOf(him))).by, 'Ana');
  assert.deepEqual(him.heard().filter(said => said.taken).at(-1).taken, [' d1']);
  const save = c => him.edit({ items: { changed: { d1: [JSON.stringify(file('1')), JSON.stringify(file(c))] } } });
  save('2');
  save('3');
  assert.equal(byId('d1').asset.hash, '1'.repeat(64), 'hers is as she left it');
  const beside = board.items.filter(it => it.type === 'text' && it.id !== 'd1');
  assert.deepEqual(beside.map(it => [it.name, it.asset.hash[0]]), [['a.md (Ben)', '3']], 'one card, as he had it last');
  her.say({ t: 'turn', at: '', id: 'd1', end: true });
  him.say({ t: 'turn', at: '', id: 'd1' });
  await until(() => turnOf(him).by === undefined);
  save('4');
  assert.equal(byId('d1').asset.hash, '4'.repeat(64));
});

test('a time no date can hold is none, in comments and in the chat', () => {
  for (const at of [1e300, -1e300, 8.7e15, 'x', null]) {
    const said = { id: 's', by: '', name: 'Ana', color: '#1f7a5c', at, text: 'hi' };
    assert.equal(normalizeThread({ id: 'k', x: 0, y: 0, said: [said] }).said[0].at, 0);
    assert.equal(readLines([{ ...said, who: 'p1' }])[0].at, 0);
  }
});

test('a board takes no more cards than it can hold', () => {
  const one = { items: { changed: { x: [null, '{"type":"note"}'] } } }, see = () => null, who = { id: 'x', name: 'X' };
  assert.equal(allow(one, who, see, { lines: [], title: '', count: MAX_ITEMS }).no, true);
  assert.equal(allow(one, who, see, { lines: [], title: '', count: 1 }).no, false);
});

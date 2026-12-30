// What two people do at the same moment, or while the line is down, is on both
// boards after: the owner's side (live/host.ts) and a guest's (live/guest.ts) for
// real, with the connection faked and the other end written out by hand.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  addItems, board, bus, byId, canEmpty, duplicateItems, emptyTrash, enterBoard, goTo, isDirty, layCombined, leaveBoard, loadBoard,
  markDirty, moveIntoBoard, newChildBoard, removeItems, renameItem, serializeBoard, setBoardMode, undo,
} from '../web/assets/js/state.ts';
import { childDoc, putChild } from '../web/assets/js/board-tree.ts';
import { combine } from '../web/assets/js/combine.ts';
import { comment } from '../web/assets/js/comments.ts';
import { timelineSteps } from '../web/assets/js/timeline.ts';
import { getAsset, holdFile, putAsset, settleFile } from '../web/assets/js/storage/assets.ts';
import { newKeys, startHost } from '../web/assets/js/live/host.ts';
import { joinBoard } from '../web/assets/js/live/guest.ts';
import { roomOf, seal } from '../web/assets/js/live/crypt.ts';
import { layStored, ownCopy, seeIn, wholeLevel } from '../web/assets/js/live/levels.ts';
import { seeLive } from '../web/assets/js/live/lay.ts';
import { BIG_FILE, LIVE_VERSION } from '../web/assets/js/live/protocol.ts';
import { fresh, note } from './state-fixtures.js';

const sleep = ms => new Promise(done => setTimeout(done, ms));
async function until(ready) {
  for (let i = 0; i < 200; i++) { const got = await ready(); if (got) return got; await sleep(10); }
  throw new Error('it never came');
}
const wired = value => JSON.parse(JSON.stringify(value));

globalThis.window ??= globalThis;
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.requestAnimationFrame ??= () => 0;
globalThis.location ??= { protocol: 'http:', hostname: 'localhost', host: 'localhost' };
globalThis.document ??= { hidden: true, baseURI: new URL('../web/', import.meta.url).href, querySelector: () => null };
class Socket {
  static OPEN = 1;
  readyState = 1;
  constructor() { Socket.last = this; }
  send() {}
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
  close() {}
}
globalThis.RTCPeerConnection = Peer;

/** The far end of one link: say something to this page, and read what it said. */
const farEnd = ({ say }) => ({
  say(said) {
    const text = JSON.stringify(said);
    for (let i = 0; i < text.length; i += 15_000) say.onmessage({ data: (i + 15_000 < text.length ? '1' : '0') + text.slice(i, i + 15_000) });
  },
  heard(t) {
    const all = [];
    let held = '';
    for (const part of say.out) { held += part.slice(1); if (part[0] === '0') { all.push(JSON.parse(held)); held = ''; } }
    return all.filter(one => one.t === t);
  },
  drop() { say.onclose(); },
});

/** Host the board on screen, with Ana let in. */
async function hosting(t) {
  const keys = newKeys();
  const host = await startHost('Kosta', keys, {
    ask: async () => true, big: async () => true, changed() {}, pointer() {}, picked() {}, worn() {}, chat() {}, keep() {}, replaced() {},
  });
  t.after(() => host.stop());
  const n = Peer.all.length, ws = Socket.last;
  ws.onmessage({ data: JSON.stringify({ from: 'd', m: await seal(keys.edit, await roomOf(keys.hosting), 'in', { t: 'knock', v: LIVE_VERSION, who: 'a'.repeat(32), name: 'Ana', tab: 1 }) }) });
  const pc = await until(() => Peer.all[n]);
  pc.chans.say.onopen();
  await sleep(0);
  const ana = farEnd(pc.chans);
  let sent = 0;
  return Object.assign(ana, {
    async edit(delta, at = '') { ana.say({ t: 'edit', n: ++sent, at, delta, label: 'Edit' }); await sleep(0); return ana.heard('ack').at(-1); },
    name(id, name, at = '') { const was = seeIn(at)('items', id); return ana.edit({ items: { changed: { [id]: [was, JSON.stringify({ ...JSON.parse(was), name })] } } }, at); },
    add: (id, card, at) => ana.edit({ items: { changed: { [id]: [null, JSON.stringify({ id, ...card })] } }, desktop: { changed: { [id]: [null, place(id, 0)] } } }, at),
  });
}
const place = (id, x) => JSON.stringify({ id, x, y: 0, w: 100, h: 100, rot: 0, z: 1 });
const words = text => ({ type: 'note', name: text, asset: null, meta: { text } });
const textsIn = at => (at ? childDoc(at).items : board.items).filter(it => it.type === 'note').map(it => it.meta.text).sort();
const start = () => { setBoardMode('desktop'); fresh(); };
/** A board with one note in it, and its card. */
const inner = text => {
  const card = newChildBoard({ x: 0, y: 0 });
  enterBoard(card.meta.board);
  const [first] = addItems([note({ meta: { text } })]);
  leaveBoard();
  return { card, at: card.meta.board, first };
};

/** Join as a guest. `meet` lets the line open, the first time and after it dropped. */
async function joining(t, doc) {
  const key = 'k'.repeat(22), room = '1'.repeat(32), states = [];
  const guest = joinBoard(room, key, 'a'.repeat(32), 'Ana', {
    state: state => states.push(state), board() {}, people() {}, role() {}, refused() {}, big() {}, chat() {}, pointer() {}, picked() {}, worn() {}, link: async () => '',
  });
  t.after(() => guest.stop());
  const meet = async whole => {
    const n = Peer.all.length, ws = Socket.last;
    ws.onmessage({ data: JSON.stringify({ m: await seal(key, room, 'out', { t: 'come' }) }) });
    const owner = farEnd((await until(() => Peer.all[n])).chans);
    owner.say({ t: 'hi', you: 'ana', by: 'ana', role: 'edit', people: [] });
    owner.say({ t: 'board', at: '', doc: whole });
    return owner;
  };
  return { guest, meet, owner: await meet(doc) };
}
const docOf = (items, more = {}) => wired({ title: 'T', items: items.map(it => ({ x: 0, y: 0, w: 100, h: 100, rot: 0, z: 1, ...it })), ...more });

// ---------------------------------------------------------------------------
// The owner's side
// ---------------------------------------------------------------------------

test('what a guest changes or says is saved with the owner\'s board', async t => {
  start();
  const [a] = addItems([note()]), ana = await hosting(t);
  markDirty(false);
  ana.name(a.id, 'hers');
  assert.equal(byId(a.id).name, 'hers');
  assert.equal(isDirty(), true);
  markDirty(false);
  ana.say({ t: 'comment', at: '', op: { do: 'add', id: 't', x: 0, y: 0, said: { id: 's', text: 'hello' } } });
  assert.equal(board.comments.length, 1);
  assert.equal(isDirty(), true);
});

test('cards the owner puts into a board a guest is in are there for both, and stay', async t => {
  start();
  const { card, at, first } = inner('first'), [mine] = addItems([note({ x: 900, meta: { text: 'precious' } })]), ana = await hosting(t);
  ana.say({ t: 'at', to: at });
  ana.name(first.id, 'one', at);
  assert.equal(moveIntoBoard([mine.id], card.id), 1);
  await sleep(0);
  assert.ok(ana.heard('edit').some(said => said.at === at &&JSON.stringify(said.delta).includes('precious')), 'she is told');
  ana.name(first.id, 'two', at);
  assert.deepEqual(textsIn(at), ['first', 'precious']);
  undo();
  assert.deepEqual([...textsIn(''), ...textsIn(at)].filter(text => text === 'precious'), ['precious'], 'and never in both');
});

test('a guest\'s change keeps the steps the owner has gone back over', async t => {
  start();
  const [a] = addItems([note({ meta: { text: 'a' } })]);
  for (let i = 1; i < 5; i++) addItems([note({ x: i * 300, meta: { text: `later ${i}` } })]);
  const ana = await hosting(t), before = timelineSteps().length;
  goTo(2);
  ana.name(a.id, 'hers');
  await sleep(700);
  assert.ok(timelineSteps().length >= before, 'none is gone');
  goTo(timelineSteps().length);
  assert.deepEqual(textsIn(''), ['a', 'later 1', 'later 2', 'later 3', 'later 4']);
  assert.equal(byId(a.id).name, 'hers');
});

test('nor are they lost from a board that is not on the owner\'s screen', () => {
  start();
  const card = newChildBoard({ x: 0, y: 0 }), at = card.meta.board;
  enterBoard(at);
  const [a] = addItems([note({ meta: { text: 'a' } })]);
  for (let i = 1; i < 4; i++) addItems([note({ x: i * 300, meta: { text: `later ${i}` } })]);
  goTo(1);
  leaveBoard();
  const was = seeIn(at)('items', a.id);
  layStored(at, { items: { changed: { [a.id]: [was, JSON.stringify({ ...JSON.parse(was), name: 'hers' })] } } }, 'Ana: Rename');
  enterBoard(at);
  goTo(timelineSteps().length);
  assert.deepEqual(textsIn(''), ['a', 'later 1', 'later 2', 'later 3']);
  assert.equal(byId(a.id).name, 'hers');
  leaveBoard();
});

test('a guest who copies the card of a board they have not opened gets a board of its own', async t => {
  start();
  const { card, at } = inner('inside'), ana = await hosting(t), { id: _id, ...face } = JSON.parse(seeLive('items', card.id));
  const { fix } = await ana.add('copy', face), other = byId('copy').meta.board;
  assert.notEqual(other, at);
  assert.deepEqual(textsIn(other), ['inside']);
  assert.ok(JSON.stringify(fix).includes(other), 'and she is told which');
});

test('and on her own machine no copy opens the first one either', () => {
  start();
  const card = newChildBoard({ x: 0, y: 0 }), at = card.meta.board;
  enterBoard(at);
  const under = newChildBoard({ x: 0, y: 0 }).meta.board;
  leaveBoard();
  putChild(under, { stub: true, title: 'Under', items: [] });
  // As for a board not opened at all: the card names it until the owner's machine has made the copy.
  assert.equal(duplicateItems([card.id])[0].meta.board, at);
});

test('a board somebody is in is not deleted for good', async t => {
  start();
  const { card, at } = inner('inside'), ana = await hosting(t);
  ana.say({ t: 'at', to: at });
  removeItems([card.id]);
  assert.equal(canEmpty(board.trash.find(entry => entry.item.id === card.id)), false);
  emptyTrash();
  assert.equal(board.trash.length, 1);
  ana.say({ t: 'at', to: '' });
  emptyTrash();
  assert.equal(board.trash.length, 0);
});

test('somebody arriving gets a gliding card where it is going', async t => {
  start();
  const [a] = addItems([note({ x: 0, y: 0 })]), ana = await hosting(t);
  document.hidden = false;
  t.after(() => { document.hidden = true; });
  ana.edit({ desktop: { changed: { [a.id]: [seeLive('desktop', a.id), place(a.id, 900)] } } });
  assert.notEqual(byId(a.id).x, 900, 'it is on its way');
  assert.equal(wholeLevel('').items.find(it => it.id === a.id).x, 900);
});

test('a guest\'s own copy has no board that was deleted', () => {
  start();
  const { card } = inner('SECRET');
  assert.ok(JSON.stringify(ownCopy()).includes('SECRET'));
  removeItems([card.id]);
  assert.ok(!JSON.stringify(ownCopy()).includes('SECRET'));
});

test('the owner\'s copy of a guest\'s card is the owner\'s', () => {
  start();
  const [a] = addItems([note({ meta: { text: 'n', by: 'ana', lock: true } })]), [copy] = duplicateItems([a.id]);
  assert.deepEqual([copy.meta.by, copy.meta.lock], [undefined, undefined]);
  assert.deepEqual([byId(a.id).meta.by, byId(a.id).meta.lock], ['ana', true]);
});

test('comments from another device come in with its changes', () => {
  start();
  const [a] = addItems([note()]), base = wired(serializeBoard());
  comment({ do: 'add', id: 't1', x: 1, y: 1, said: { id: 's1', text: 'from the phone' } });
  const theirs = wired(serializeBoard());
  loadBoard(wired(base));
  renameItem(a.id, 'here');
  comment({ do: 'add', id: 't2', x: 1, y: 1, said: { id: 's2', text: 'from here' } });
  assert.equal(layCombined(combine(base, wired(serializeBoard()), theirs)), true);
  assert.deepEqual(board.comments.map(one => one.id).sort(), ['t1', 't2']);
  assert.equal(byId(a.id).name, 'here');
});

// ---------------------------------------------------------------------------
// A guest's side
// ---------------------------------------------------------------------------

test('a change not sent yet is not undone by one that arrives', async t => {
  start();
  const { owner } = await joining(t, docOf([{ id: 'a', ...words('a') }])), was = seeLive('desktop', 'a');
  byId('a').x = 100;
  bus.emit('geom', ['a']);
  owner.say({ t: 'edit', at: '', delta: { desktop: { changed: { a: [was, JSON.stringify({ ...JSON.parse(was), x: 50 })] } } } });
  await sleep(0);
  assert.equal(JSON.parse(owner.heard('edit').at(-1).delta.desktop.changed.a[1]).x, 100, 'the owner is told 100');
  assert.equal(byId('a').x, 100, 'and 100 it stays');
});

test('the owner\'s answer about one board is not laid on another', async t => {
  start();
  const { owner } = await joining(t, docOf([]));
  owner.say({ t: 'ack', n: 0, at: 'elsewhere', fix: { items: { changed: { p: [null, JSON.stringify({ id: 'p', ...words('p') })] } } } });
  assert.equal(byId('p'), undefined);
  owner.say({ t: 'ack', n: 0, at: '', fix: { items: { changed: { p: [null, JSON.stringify({ id: 'p', ...words('p') })] } } } });
  assert.ok(byId('p'));
});

test('what was done while the line was dead is there when it is back, and undoes nobody', async t => {
  start();
  const cards = [{ id: 'a', ...words('a') }, { id: 'b', ...words('b') }];
  const { owner, meet } = await joining(t, docOf(cards));
  renameItem('a', 'mine');
  renameItem('b', 'mine too');
  const [made] = addItems([note({ meta: { text: 'made' } })]), [heard] = addItems([note({ meta: { text: 'heard' } })]);
  await sleep(200);
  assert.ok(owner.heard('edit').length);
  owner.drop();
  // Meanwhile somebody renamed b, and binned one card that had arrived.
  const bin = [{ item: { ...wired(heard) }, at: 1 }];
  const again = await meet(docOf([cards[0], { ...cards[1], name: 'theirs' }], { trash: bin }));
  assert.equal(byId('a').name, 'mine');
  assert.equal(byId('b').name, 'theirs');
  assert.ok(byId(made.id));
  assert.equal(byId(heard.id), undefined, 'what is in the bin stays there');
  await sleep(200);
  const told = JSON.stringify(again.heard('edit'));
  assert.ok(told.includes('mine') && told.includes(made.id), 'and the owner is told again');
});

test('a card waiting for the owner\'s yes goes to its own board, whichever is on screen', async t => {
  start();
  const { card, at } = inner('inside'), top = wired(serializeBoard()), { boards, ...bare } = top;
  const { owner, guest } = await joining(t, { ...bare, boards: { [at]: { stub: true, title: 'In', items: [] } } });
  const hash = 'e'.repeat(64);
  putAsset(hash, new Blob(['x']), { mime: 'video/mp4', ext: 'mp4', name: 'film.mp4' });
  getAsset(hash).size = BIG_FILE + 1;
  const [film] = addItems([{ type: 'video', w: 100, h: 100, name: 'film', asset: { hash } }]);
  await guest.go(at);
  await sleep(0);
  assert.equal(owner.heard('big').length, 1);
  assert.ok(!JSON.stringify(owner.heard('edit')).includes(film.id), 'held back until then');
  owner.say({ t: 'board', at, doc: boards[at] });
  assert.equal(byId(card.id), undefined);
  owner.say({ t: 'big', hash, yes: true });
  await sleep(0);
  const said = owner.heard('edit').at(-1);
  assert.equal(said.at, '');
  assert.ok(said.delta.items.changed[film.id] && said.delta.desktop.changed[film.id]);
});

test('a photo still being read is told of before its board is left', async t => {
  start();
  const { at } = inner('inside'), { owner, guest } = await joining(t, wired(serializeBoard()));
  const held = holdFile(new File(['x'], 'p.png', { type: 'image/png' }));
  const [pic] = addItems([{ type: 'image', w: 100, h: 100, name: 'p', asset: { hash: held } }]);
  const going = guest.go(at);
  await sleep(50);
  assert.equal(owner.heard('at').length, 0);
  byId(pic.id).asset.hash = 'd'.repeat(64);
  settleFile(held, 'd'.repeat(64));
  await going;
  await sleep(0);
  assert.ok(owner.heard('edit').some(said => said.at === '' && said.delta.items?.changed[pic.id]));
  assert.equal(owner.heard('at').at(-1).to, at);
});

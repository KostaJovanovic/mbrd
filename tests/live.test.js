// Boards edited together: a guest's copy ends up the same as the owner's board,
// what arrives broken changes nothing, the introducer lets nobody pose as the
// owner, and a guest's page never files somebody else's board as its own.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  board, addItems, removeItems, setTitle, setSetting, setNoteContent, setNoteTint, setBoardMode, bus, byId,
  serializeBoard, markGuestBoard, undo, redo, restoreItems, emptyTrash, enterBoard, leaveBoard, newChildBoard, renameItem, notUsersBoard, ensureGhostCards, dismissGhosts,
} from '../web/assets/js/state.ts';
import { newBoard, setMayLeave } from '../web/assets/js/storage/storage.ts';
import { setStoreBackend } from '../web/assets/js/storage/idb.ts';
import { memoryStore } from './helpers.js';
import { startFeed } from '../web/assets/js/live/feed.ts';
import { layStored, seeIn, wholeLevel } from '../web/assets/js/live/levels.ts';
import { allow, truthOf } from '../web/assets/js/live/rules.ts';
import { keysOf } from '../web/assets/js/live/patch.ts';
import { childDoc } from '../web/assets/js/board-tree.ts';
import { setApart } from '../web/assets/js/history.ts';
import { diff, snapshot, timelineSteps } from '../web/assets/js/timeline.ts';
import { layAgain, layBoard, layEdit, layLook, seeLive } from '../web/assets/js/live/lay.ts';
import { readCode, showCode, tidyCode } from '../web/assets/js/live/code.ts';
import { keysOfCode, roomOf, seal, secret, unseal } from '../web/assets/js/live/crypt.ts';
import { readJoin } from '../web/assets/js/live/guest.ts';
import { cleanName, readPeople, readPointer, PEOPLE_COLORS } from '../web/assets/js/live/protocol.ts';
import { nearby } from '../web/assets/js/live/link.ts';
import { hear, gone, newTag, MAX_NOTE, REFUSED, REPLACED } from '../introducer/room.mjs';
import { fresh, photo, note } from './state-fixtures.js';

/** What everybody on a board has to agree about. */
const agreed = () => {
  const { items, connections, title, layouts } = serializeBoard();
  return { items, connections, title, settings: layouts.desktop.settings };
};
/** As the wire leaves it. */
const wired = value => JSON.parse(JSON.stringify(value));

test('an address on the internet is tried at the ports after it too, and one at home only as it is', () => {
  const at = (port, typ) => ({ candidate: `candidate:1 1 UDP 16777 203.0.113.5 ${port} typ ${typ} raddr 0.0.0.0 rport 0`, sdpMid: '0' });
  const all = nearby(at(4096, 'srflx'));
  assert.deepEqual([all.length, all[0], all[1], all.at(-1)], [17, at(4096, 'srflx'), at(4097, 'srflx'), at(4112, 'srflx')]);
  assert.equal(nearby(at(65530, 'srflx')).length, 6, 'no port past the last');
  assert.deepEqual(nearby(at(4096, 'host')), [at(4096, 'host')]);
  assert.deepEqual(nearby({}), [{}]);
});

test('a guest who lays every change has the owner\'s board',async () => {
  globalThis.window ??= globalThis;
  setBoardMode('desktop');
  fresh();
  const [a, b, c] = addItems([photo({ x: 0, y: 0 }), note({ x: 300, y: 0 }), note({ x: 600, y: 0 })]);
  const start = wired(wholeLevel('')), said = [];
  const feed = startFeed({
    edit: (at, delta) => said.push(['edit', wired(delta)]), look: (at, doc) => said.push(['look', wired(doc)]), boards() {},
  });

  // A drag names its card alone, and goes out without a look at the whole board.
  byId(a.id).x = 120;
  bus.emit('geom', [a.id]);
  await new Promise(done => setTimeout(done, 60));
  assert.equal(said.length, 1, 'a drag is told while it goes on');
  assert.deepEqual(Object.keys(said[0][1]), ['desktop'], 'and tells of nothing but the place');

  setNoteContent(b.id, null, 'one, changed');
  setNoteTint(b.id, 2);
  removeItems([c.id]);
  addItems([note({ x: 0, y: 400 })]);
  setTitle('Together');
  feed.now();
  setSetting('grid', !board.settings.grid);
  feed.now();
  feed.stop();
  const owner = wired(agreed());

  layBoard(start);
  assert.notDeepEqual(wired(agreed()), owner);
  for (const [kind, what] of said) (kind === 'edit' ? layEdit : layLook)(what);
  assert.deepEqual(wired(agreed()), owner);
});

/** What `edit` changes here, as somebody on another machine would send it. */
function did(edit) {
  const before = snapshot(), kept = wired(wholeLevel(''));
  edit();
  const delta = wired(diff(before, snapshot()));
  layBoard(kept);
  return delta;
}
const facts = () => ({ lines: board.connections, title: board.title });
const ana = { id: 'aaaaaaaaaaaa', name: 'Ana' }, marko = { id: 'bbbbbbbbbbbb', name: 'Marko' }, owner = { id: '', name: 'Kosta' };
/** Ask the rules, and lay what they let through. */
function asks(who, delta) {
  const { delta: ok, no } = allow(delta, who, seeLive, facts());
  if (ok) layEdit(ok);
  return no;
}

test('a guest adds, changes and bins, and only the adder or the owner deletes for good', () => {
  setBoardMode('desktop');
  fresh();
  const [mine] = addItems([note({ x: 0, y: 0 })]);
  const was = new Set(board.items.map(it => it.id));
  assert.equal(asks(ana, did(() => { addItems([note({ x: 300, y: 0 })]); })), false);
  const hers = board.items.find(it => !was.has(it.id));
  assert.equal(hers.meta.by, ana.id, 'a card is tagged with who added it');

  // Two people, two fields of one card.
  const move = did(() => { byId(mine.id).x = 50; }), word = did(() => { renameItem(mine.id, 'Named'); });
  asks(ana, move);
  asks(marko, word);
  assert.equal(byId(mine.id).x, 50);
  assert.equal(byId(mine.id).name, 'Named');

  // Whoever bins it, the owner of the board writes down who.
  asks(marko, did(() => { removeItems([hers.id]); }));
  const [entry] = board.trash;
  assert.deepEqual([entry.item.id, entry.by, entry.name, entry.item.meta.by], [hers.id, marko.id, 'Marko', ana.id]);
  assert.equal(asks(marko, did(() => { emptyTrash(); })), true, 'not for good, not by him');
  assert.equal(board.trash.length, 1);
  asks(marko, did(() => { restoreItems([hers.id]); }));
  assert.equal(byId(hers.id)?.meta.by, ana.id, 'and brought back it is still hers');
  assert.equal(board.trash.length, 0);
  asks(ana, did(() => { removeItems([hers.id]); }));
  assert.equal(asks(ana, did(() => { emptyTrash(); })), false);
  assert.equal(board.trash.length, 0);

  // A card taken off with no bin entry is binned all the same, unless it is their own.
  asks(marko, { items: { changed: { [mine.id]: [seeLive('items', mine.id), null] } } });
  assert.equal(board.trash[0]?.item.id, mine.id);
});

test('a lock stops everybody but whoever added the card and the owner, and nobody signs as another', () => {
  fresh();
  asks(ana, did(() => { addItems([note({ x: 0, y: 0 })]); }));
  const card = board.items.find(it => it.meta.by === ana.id);
  const lock = did(() => { byId(card.id).meta.lock = true; });
  assert.equal(asks(marko, lock), true);
  assert.equal(byId(card.id).meta.lock, undefined);
  assert.equal(asks(ana, lock), false);
  assert.equal(byId(card.id).meta.lock, true);
  const move = did(() => { byId(card.id).x = 900; });
  assert.equal(asks(marko, move), true);
  assert.notEqual(byId(card.id).x, 900);
  assert.ok(truthOf(move, seeLive, facts()).desktop.changed[card.id], 'and he is told where it really is');
  asks(marko, did(() => { removeItems([card.id]); }));
  assert.ok(byId(card.id));
  assert.equal(asks(owner, move), false);
  assert.equal(byId(card.id).x, 900);
  asks(marko, did(() => { byId(card.id).meta.by = marko.id; }));
  assert.equal(byId(card.id).meta.by, ana.id);
});

test('what this person has just changed is not put back by an older word', () => {
  fresh();
  const [a] = addItems([note({ x: 0, y: 0 })]);
  const theirs = did(() => { byId(a.id).x = 500; byId(a.id).y = 500; });
  const ours = did(() => { byId(a.id).x = 40; });
  layEdit(ours);
  layEdit(theirs, new Set(keysOf(ours)));
  assert.deepEqual([byId(a.id).x, byId(a.id).y], [40, 500]);
});

test('each person undoes their own, and only where nobody has been since', () => {
  fresh();
  const [a, b] = addItems([note({ x: 0, y: 0 }), note({ x: 300, y: 0 })]);
  setApart(layAgain);
  try {
    renameItem(a.id, 'mine');
    renameItem(b.id, 'mine too');
    layEdit(did2(() => { byId(b.id).name = 'hers'; byId(a.id).x = 700; }));
    undo();
    assert.equal(byId(b.id).name, 'hers', 'a field she has changed since stays');
    undo();
    assert.notEqual(byId(a.id).name, 'mine');
    assert.equal(byId(a.id).x, 700, 'and so does the rest of the card');
    redo();
    assert.equal(byId(a.id).name, 'mine');
  } finally { setApart(null); }
});
/** did(), but the history of this board stays. */
function did2(edit) {
  const before = snapshot();
  edit();
  const delta = wired(diff(before, snapshot())), back = {};
  for (const part of ['items', 'desktop']) if (delta[part]) back[part] = { changed: Object.fromEntries(Object.entries(delta[part].changed).map(([id, [x, y]]) => [id, [y, x]])) };
  layEdit(back);
  return delta;
}

test('an edit to a board that is not on the owner\'s screen lands as it would on it', () => {
  fresh();
  const card = newChildBoard({ x: 0, y: 0 }), id = card.meta.board;
  enterBoard(id);
  const [a] = addItems([note({ x: 0, y: 0 })]);
  const before = snapshot();
  byId(a.id).x = 120;
  const [b] = addItems([note({ x: 400, y: 0 })]);
  const delta = wired(diff(before, snapshot()));
  removeItems([b.id]);
  byId(a.id).x = 0;
  board.trash = [];
  leaveBoard();
  const see = seeIn(id), { delta: ok } = allow({ ...delta, trash: undefined }, ana, see, { lines: [], title: 'x' });
  layStored(id, ok, 'Ana: Add');
  assert.equal(childDoc(id).items.find(it => it.id === a.id).x, 120);
  enterBoard(id);
  assert.equal(byId(a.id).x, 120);
  assert.equal(byId(b.id)?.meta.by, ana.id);
  assert.equal(timelineSteps().at(-1)?.label, 'Ana: Add', 'and it is in that board\'s history');
  leaveBoard();
});

test('a change that makes no sense changes nothing', () => {
  fresh();
  const [a] = addItems([note()]);
  for (const delta of [null, 7, 'x', [], {}, { items: 3 }, { items: { changed: [] } }, { items: { changed: { [a.id]: 'x' } } },
    { items: { changed: { [a.id]: ['{', '{'] } } }, { desktop: { changed: { nobody: [null, '{"x":1}'] } } },
    { desktop: { changed: { [a.id]: [null, '{"x":"far","y":null,"w":-5}'] } } }, { rest: { title: 5 } }]) {
    layEdit(delta);
    const live = byId(a.id);
    assert.ok(live && [live.x, live.y, live.w, live.h].every(Number.isFinite) && live.w > 0, JSON.stringify(delta));
  }
});

test('names, colours and pointers from outside are cleaned', () => {
  assert.equal(cleanName('  Ana\n\u202e Marija  '), 'Ana Marija');
  assert.equal(cleanName({}), '');
  assert.equal(cleanName('x'.repeat(200)).length, 32);
  const [p] = readPeople([{ id: 'p1', name: '', color: 'url(//x)', role: 'admin' }]);
  assert.deepEqual(p, { id: 'p1', name: 'Guest', color: PEOPLE_COLORS[0], role: 'look', at: '', where: '' });
  assert.equal(readPointer('{"x":1,"y":null}'), null);
  assert.equal(readPointer('{"who":"host","x":1,"y":2}', 'p1').who, 'p1', 'nobody points as somebody else');
  assert.equal(readJoin('#join=abc'), null);
});

test('a sealed note opens with its own key, room and direction only', async () => {
  const key = secret(), sealed = await seal(key, 'r1', 'in', { t: 'knock' });
  assert.deepEqual(await unseal(key, 'r1', 'in', sealed), { t: 'knock' });
  assert.equal(await unseal(secret(), 'r1', 'in', sealed), null);
  assert.equal(await unseal(key, 'r2', 'in', sealed), null);
  assert.equal(await unseal(key, 'r1', 'out', sealed), null);
  assert.equal(await unseal(key, 'r1', 'in', 'rubbish !'), null);
});

test('a code is read however it is typed, and always opens the same room', async () => {
  assert.equal(readCode(' k7qm 4txb '), 'K7QM4TXB');
  assert.equal(readCode(showCode('K7QM4TXB')), 'K7QM4TXB');
  for (const typed of ['', 'K7QM', 'K7QM-4TXB2', 'K7QM-4TX0', 'К7QM-4TXB']) assert.equal(readCode(typed), '', typed);
  assert.deepEqual(['k7q', 'k7qm', 'k7qm4', 'k7qm-4txb9'].map(t => tidyCode(t, false)), ['K7Q', 'K7QM-', 'K7QM-4', 'K7QM-4TXB']);
  assert.equal(tidyCode('K7QM', true), 'K7QM', 'the dash can be taken out');
  const { hosting, key } = await keysOfCode('K7QM4TXB');
  assert.deepEqual(await keysOfCode('K7QM4TXB'), { hosting, key });
  assert.notEqual(hosting, key);
  assert.notEqual((await keysOfCode('K7QM4TXC')).hosting, hosting);
});

/** A socket that keeps what it was told. */
function sock() {
  const s = { tag: newTag(), said: [], closed: 0, setTag(tag) { s.tag = tag; }, send(text) { s.said.push(JSON.parse(text)); }, close(code) { s.closed = code; } };
  return s;
}

test('the introducer passes notes between the owner and one guest', async () => {
  const hosting = secret(), room = await roomOf(hosting), say = (all, s, what) => hear(room, all, s, JSON.stringify(what));
  const guest = sock(), other = sock(), host = sock(), thief = sock(), all = [guest, other, host, thief];
  await say(all, guest, { as: 'guest' });
  await say(all, other, { as: 'guest' });
  assert.deepEqual(guest.said, [{ host: false }]);
  await say(all, thief, { as: 'host', secret: secret() });
  assert.equal(thief.closed, REFUSED, 'the link alone hosts nothing');
  await say(all, host, { as: 'host', secret: hosting });
  assert.deepEqual(guest.said.at(-1), { host: true });
  await say(all, guest, { m: 'hello' });
  assert.deepEqual(host.said.at(-1), { from: guest.tag.id, m: 'hello' });
  await say(all, host, { to: guest.tag.id, m: 'come' });
  assert.deepEqual(guest.said.at(-1), { m: 'come' });
  assert.ok(!other.said.some(s => s.m), 'nobody else hears it');

  const again = sock();
  await say([...all, again], again, { as: 'host', secret: hosting });
  assert.equal(host.closed, REPLACED);
  gone([guest, other, again], host.tag);
  assert.deepEqual(guest.said.at(-1), { host: true }, 'the one replaced takes nobody\'s owner away');
  gone([guest, other], again.tag);
  assert.deepEqual(guest.said.at(-1), { host: false });
});

test('the introducer closes on rubbish and on a flood', async () => {
  for (const text of ['{', '7', 'x'.repeat(MAX_NOTE + 1), '{"as":"admin"}', new ArrayBuffer(4)]) {
    const s = sock();
    await hear('r', [s], s, text);
    assert.equal(s.closed, REFUSED);
  }
  const s = sock();
  await hear('r', [s], s, '{"as":"guest"}');
  for (let i = 0; i < 241; i += 1) await hear('r', [s], s, '{"m":"x"}');
  assert.equal(s.closed, REFUSED);
});

test('New asks first while people are on the board, and No keeps it', async () => {
  setStoreBackend(memoryStore());
  fresh([note()]);
  setMayLeave(async () => false);
  assert.equal(await newBoard(), false);
  assert.equal(board.items.length, 1);
  setMayLeave(async () => true);
  assert.equal(await newBoard(), true);
  assert.equal(board.items.length, 0);
  setStoreBackend(null);
});

// Last: there is no way back from a guest's page.
test('a guest\'s board is not the user\'s, and its hints are the owner\'s', async () => {
  setBoardMode('desktop');
  fresh();
  const [hint] = ensureGhostCards(), said = [];
  assert.ok(hint);
  const doc = wired(wholeLevel(''));
  const feed = startFeed({ edit: (at, delta) => said.push(wired(delta)), look() {}, boards() {} });
  Object.assign(byId(hint), { x: 1234, y: -567 });
  bus.emit('geom', [hint]);
  feed.now();
  addItems([note()]);
  dismissGhosts();
  feed.now();
  feed.stop();

  assert.equal(notUsersBoard(), false);
  markGuestBoard();
  assert.equal(notUsersBoard(), true, 'so no writer keeps it');
  layBoard(doc);
  assert.ok(byId(hint), 'the hints come with the board');
  layEdit(said[0]);
  assert.deepEqual([byId(hint).x, byId(hint).y], [1234, -567], 'and move with the owner\'s');
  for (const delta of said.slice(1)) layEdit(delta);
  assert.equal(byId(hint), undefined, 'and go when theirs do');
  assert.deepEqual(ensureGhostCards(), [], 'and none are made here');
});

// Several people in one text (live/texts.ts): the owner's machine and guests
// joined by lines with a delay, everybody typing, and in the end one text.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32 } from '../web/assets/js/util.ts';
import { changeOf, looksOf, moved } from '../web/assets/js/live/flat.ts';
import { linesFlat, flatLines } from '../web/assets/js/canvas/note-model.ts';
import { startTexts } from '../web/assets/js/live/texts.ts';
import * as Y from '../web/assets/vendor/yjs/yjs.mjs';

globalThis.window ??= globalThis;

test('one change is found where it was typed', () => {
  assert.equal(changeOf('abc', 'abc'), null);
  assert.deepEqual(changeOf('aaa', 'aaaa', 1), { at: 0, gone: 0, text: 'a' });
  assert.deepEqual(changeOf('aaa', 'aaaa', 4), { at: 3, gone: 0, text: 'a' });
  assert.deepEqual(changeOf('aaa', 'aa', 1), { at: 1, gone: 1, text: '' });
  assert.deepEqual(changeOf('one two', 'one, too'), { at: 3, gone: 3, text: ', to' });
  // Two characters whose first halves are the same are not cut in two.
  const { at, gone, text } = changeOf('x😀', 'x😁');
  assert.equal('x😀'.slice(0, at) + text + 'x😀'.slice(at + gone), 'x😁');
  assert.equal(at, 1);
});

test('a place is followed through what others wrote', () => {
  assert.equal(moved(5, [{ retain: 2 }, { insert: 'abc' }]), 8);
  assert.equal(moved(2, [{ retain: 2 }, { insert: 'abc' }]), 2);
  assert.equal(moved(5, [{ retain: 1 }, { delete: 2 }]), 3);
  assert.equal(moved(2, [{ retain: 1 }, { delete: 9 }]), 1);
  assert.deepEqual(looksOf(['a', 'a', 'a'], ['a', 'b', 'b']), [[1, 2, 'b']]);
});

test('a note is the same lines after it was characters', () => {
  const run = (text, more = {}) => ({ title: false, font: 'sheet', size: 1, text, ...more });
  const lines = [[run('Head', { title: true })], [run('one '), run('two', { wash: 'olive', font: 'mono', size: 1.3 })], [run('', { title: true })], [run('end')]];
  assert.deepEqual(flatLines(linesFlat(lines, 'center')), lines);
});

test('no emoji is cut in two, whichever half it shares with the one it replaces', () => {
  for (const [was, now, caret] of [['🥀 a', '🕀 a', 2], ['x😀', 'x😁', 3], ['😀', '😀😁'], ['😀😁', '😁', 0], ['a🥀', 'a🕀🥀'], ['🥀🕀', '🕀']]) {
    const { at, gone, text } = changeOf(was, now, caret);
    assert.equal(was.slice(0, at) + text + was.slice(at + gone), now);
    for (const part of [was.slice(0, at), was.slice(at, at + gone), was.slice(at + gone), text]) assert.ok(part.isWellFormed(), `${was} to ${now}`);
  }
});

/** The owner's machine and `n` guests. Lines are queues, let through by `run`. `card.most`
 *  is what it holds, and one that is `gone` is in the bin. */
function meeting(card, n, kind = 'note') {
  const written = [], waiting = [];
  const people = [{ id: 'host', name: 'K', color: '#1' }, ...Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `G${i}`, color: '#2' }))];
  const guests = [];
  const post = (to, said, from) => waiting.push(() => to().heard(JSON.parse(JSON.stringify(said)), from));
  const start = () => startTexts(Y, {
    say(said, to, but) { for (const id of to) if (id !== but) post(() => guests[id.slice(1)], said, ''); },
    people: () => people, me: () => 'host',
    read: async () => (card.gone ? null : { kind, flat: card.now }),
    async write(_at, _id, _kind, now, by, end) {
      if (card.gone) return null;
      card.now = card.most ? { ...now, text: now.text.slice(0, card.most), looks: now.looks.slice(0, card.most) } : now;
      written.push([now.text, by, end]);
      return card.now;
    },
    async left(_at, _id, now) { card.left = now.text; },
  });
  let host = start();
  for (let i = 0; i < n; i++) guests.push(startTexts(Y, { say: said => { if (!m.cut) post(() => host, said, `p${i}`); }, people: () => people, me: () => `p${i}` }));
  const settle = async () => { for (let i = 0; i < 400; i++) { waiting.shift()?.(); await null; await null; await null; if (!waiting.length) await new Promise(r => setTimeout(r, 1)); if (!waiting.length && i > 5) break; } };
  const m = {
    get host() { return host; }, guests, written, waiting, settle, cut: false,
    /** The line of every guest goes, and with `anew` the owner hosts again later. */
    drop(anew = false) {
      waiting.length = 0;
      m.cut = true;
      if (anew) { host.stop(); waiting.length = 0; } else guests.forEach((_g, i) => host.left(`p${i}`));
      for (const g of guests) g.down();
      if (anew) host = start();
    },
    back() { m.cut = false; for (const g of guests) g.again(); },
    stop() { host.stop(); for (const g of guests) g.stop(); },
  };
  return m;
}
const later = ms => new Promise(done => { setTimeout(done, ms); });

/** An editor that is only its text and its caret. */
function editor(texts, opened) {
  const ed = { now: opened, at: 0, carets: [] };
  ed.line = texts.open('', 'note', 'note', opened, { take(now, move, at) { ed.now = now; ed.at = at ?? move(ed.at); }, carets(list) { ed.carets = list; }, ended() { ed.line = null; } });
  ed.type = text => { const { now, at } = ed; ed.now = { ...now, text: now.text.slice(0, at) + text + now.text.slice(at), looks: [...now.looks.slice(0, at), ...Array.from(text, () => 'x'), ...now.looks.slice(at)] }; ed.at += text.length; ed.line.edit(ed.now, ed.at); };
  ed.back = () => { const { now, at } = ed; if (!at) return; ed.now = { ...now, text: now.text.slice(0, at - 1) + now.text.slice(at), looks: [...now.looks.slice(0, at - 1), ...now.looks.slice(at)] }; ed.at -= 1; ed.line.edit(ed.now, ed.at); };
  return ed;
}
const flat = text => ({ text, looks: Array.from(text, () => 'o'), align: 'left' });

test('three people type at once and all have the same text', async () => {
  for (let seed = 1; seed <= 25; seed++) {
    const rnd = mulberry32(seed), card = { now: flat('Hello there.\nAnd more.') }, m = meeting(card, 2);
    const eds = [editor(m.host, card.now), ...m.guests.map(g => editor(g, card.now))];
    for (let i = 0; i < 80; i++) {
      const ed = eds[Math.floor(rnd() * 3)], r = rnd();
      if (r < 0.2) ed.at = Math.floor(rnd() * (ed.now.text.length + 1));
      else if (r < 0.7) ed.type('abc de\n'[Math.floor(rnd() * 7)]);
      else if (r < 0.9) ed.back();
      else if (r < 0.95) ed.line.hold(true); else ed.line.hold(false);
      if (rnd() < 0.5) { m.waiting.shift()?.(); await null; await null; }
    }
    for (const ed of eds) ed.line.hold(false);
    await m.settle();
    assert.equal(eds[1].now.text, eds[0].now.text, `seed ${seed}`);
    assert.equal(eds[2].now.text, eds[0].now.text, `seed ${seed}`);
    assert.deepEqual(eds[2].now.looks, eds[0].now.looks, `seed ${seed}`);
    for (const ed of eds) ed.line.close();
    await m.settle();
    assert.equal(card.now.text, eds[0].now.text, 'the card says it');
    assert.equal(m.written.at(-1)[2], true, 'and is told once everybody has left');
    m.stop();
  }
});

test('undo and cancel are one’s own typing only, and a caret keeps its place', async () => {
  const card = { now: flat('one two') }, m = meeting(card, 1);
  const k = editor(m.host, card.now), g = editor(m.guests[0], card.now);
  await m.settle();
  k.at = 7; k.line.caret(7, 7);
  g.at = 3; g.type(' and a half');
  await m.settle();
  assert.equal(k.at, 18, 'pushed along by what came before it');
  k.type('!');
  await m.settle();
  assert.equal(g.line.along, true);
  assert.equal(g.line.others >= 0, true);
  k.line.undo();
  await m.settle();
  assert.equal(g.now.text, 'one and a half two');
  k.type('?');
  await m.settle();
  assert.equal(g.line.close(true).text, 'one two?', 'cancelled: the other’s letter stays');
  await m.settle();
  assert.equal(k.now.text, 'one two?');
  assert.equal(k.carets.length, 0);
  m.stop();
});

test('what is typed before the owner’s copy comes is not lost', async () => {
  const card = { now: flat('Now says this') }, m = meeting(card, 1);
  const g = editor(m.guests[0], flat('Now says'));
  g.at = 8; g.type(' hm');
  await m.settle();
  assert.match(g.now.text, /^Now says/);
  assert.match(g.now.text, / hm/);
  assert.match(g.now.text, / this/);
  g.line.close();
  await m.settle();
  assert.equal(card.now.text, g.now.text);
  m.stop();
});

test('hosting again says nothing twice, and keeps what was typed while the line was down', async () => {
  const card = { now: flat('Hello') }, m = meeting(card, 2);
  const g = editor(m.guests[0], card.now), h = editor(m.guests[1], card.now);
  await m.settle();
  g.at = h.at = 5; g.type(' there');
  await later(140); await m.settle();
  m.drop(true);
  g.type(' again'); h.at = 0; h.type('Oh. ');
  h.line.close();
  card.now = flat('Well. ' + card.now.text);
  m.back();
  await m.settle(); await later(140); await m.settle();
  assert.equal(g.now.text, card.now.text);
  assert.match(card.now.text, /^(Well\. Oh\. |Oh\. Well\. )Hello there again$/);
  assert.equal(g.line.along, true);
  g.type('!');
  await m.settle(); await later(140);
  assert.match(card.now.text, /again!$/);
  m.stop();
});

test('a line that drops and comes back loses no letter, of a closed note either', async () => {
  const card = { now: flat('Hello') }, m = meeting(card, 2);
  const g = editor(m.guests[0], card.now), h = editor(m.guests[1], card.now);
  await m.settle();
  g.at = 5; h.at = 0;
  // Typed into a line already dead, and closed.
  g.type(' there'); g.line.close(); h.type('Oh. ');
  m.drop();
  await m.settle();
  m.back();
  await m.settle(); await later(140); await m.settle();
  assert.equal(card.now.text, 'Oh. Hello there');
  assert.equal(h.now.text, 'Oh. Hello there');
  m.stop();
});

test('a text closed before the owner’s copy came is as it was, and not empty', async () => {
  const card = { now: flat('Keep me') }, m = meeting(card, 1);
  assert.equal(editor(m.guests[0], card.now).line.close().text, 'Keep me');
  await m.settle();
  // Where the owner has none to share, the editor goes on by itself.
  card.gone = true;
  const g = editor(m.guests[0], card.now), { line } = g;
  g.at = 7; g.type('!');
  assert.equal(line.close().text, 'Keep me!');
  const h = editor(m.guests[0], card.now);
  await m.settle();
  assert.equal(h.line, null, 'told that it is alone');
  // The line fell before the copy came: asked for again.
  card.gone = false;
  const k = editor(m.guests[0], card.now);
  k.at = 7; k.type('?');
  m.drop(); m.back();
  await m.settle(); await later(140); await m.settle();
  assert.equal(card.now.text, 'Keep me?');
  m.stop();
});

test('a note its card cannot hold is not cut for those who write in it', async () => {
  const card = { now: flat('x'.repeat(20)), most: 25 }, m = meeting(card, 2);
  const k = editor(m.host, card.now), g = editor(m.guests[0], card.now);
  await m.settle();
  k.at = 20; k.type('and ten more');
  await later(140);
  m.host.changed('', ['note']);
  await m.settle();
  const late = editor(m.guests[1], card.now);
  await m.settle();
  for (const ed of [k, g, late]) assert.equal(ed.now.text.length, 32);
  assert.equal(card.now.text.length, 25);
  for (const ed of [k, g, late]) ed.line.close();
  await m.settle();
  assert.equal(card.left?.length, 32, 'and all of it is there once everybody has left');
  m.stop();
});

test('words stay whole while others write in the middle of composing one', async () => {
  const card = { now: flat('ab cd') }, m = meeting(card, 1), k = editor(m.host, card.now), g = editor(m.guests[0], card.now);
  await m.settle();
  k.at = 2; k.line.hold(true); k.type('h');
  await m.settle();
  g.at = 4; g.type('XYZ');
  await m.settle();
  for (const c of 'ello') k.type(c);
  k.line.hold(false);
  await m.settle();
  assert.equal(k.now.text, 'abhello XYZcd');
  assert.equal(k.at, 7);
  assert.equal(g.now.text, k.now.text);
  // Taking away what was seen takes nothing else.
  k.line.hold(true);
  g.at = 7; g.type('!');
  await m.settle();
  k.at = 8; k.back(); k.line.hold(false);
  await m.settle();
  assert.equal(g.now.text, 'abhello!XYZcd');
  m.stop();
  for (let seed = 1; seed <= 12; seed++) {
    const rnd = mulberry32(seed), one = { now: flat('start end') }, n = meeting(one, 2), eds = [editor(n.host, one.now), ...n.guests.map(x => editor(x, one.now))];
    await n.settle();
    eds.forEach((ed, i) => { ed.word = ['alpha ', 'bravo ', 'chars '][i]; ed.k = 0; ed.at = 5; });
    const key = ed => { if (!ed.k) ed.line.hold(true); ed.type(ed.word[ed.k]); ed.k = (ed.k + 1) % ed.word.length; if (!ed.k) ed.line.hold(false); };
    for (let i = 0; i < 60; i++) { key(eds[Math.floor(rnd() * 3)]); if (rnd() < 0.6) { n.waiting.shift()?.(); await null; await null; } }
    for (const ed of eds) while (ed.k) key(ed);
    await n.settle();
    assert.equal(eds[0].now.text.replace(/alpha |bravo |chars /g, ''), 'start end', `seed ${seed}`);
    n.stop();
  }
});

test('stopping and saving write what guests typed a moment ago', async () => {
  for (const how of ['stop', 'flush']) {
    const card = { now: { text: 'Hello', looks: [] } }, m = meeting(card, 1, 'doc'), g = editor(m.guests[0], card.now);
    await m.settle();
    g.at = 5; g.now = { text: 'Hello there', looks: [] }; g.line.edit(g.now, 11);
    await m.settle();
    assert.equal(card.now.text, 'Hello');
    await m.host[how]();
    assert.equal(card.now.text, 'Hello there', how);
    m.stop();
  }
});

test('the owner opening a text with what its card said before takes nobody’s words', async () => {
  const card = { now: flat('Old.') }, old = card.now, m = meeting(card, 1), g = editor(m.guests[0], card.now);
  await m.settle();
  g.at = 4; g.type(' New.');
  await m.settle(); await later(140);
  const k = editor(m.host, old);
  await m.settle();
  assert.equal(k.now.text, 'Old. New.');
  assert.equal(g.now.text, 'Old. New.');
  m.stop();
});

test('what is typed while its card is in the bin is on it once it is back', async () => {
  const card = { now: flat('Note.') }, m = meeting(card, 1), g = editor(m.guests[0], card.now);
  await m.settle();
  card.gone = true;
  g.at = 5; g.type(' More.');
  await m.settle(); await later(140);
  g.line.close();
  await m.settle();
  card.gone = false;
  m.host.changed('', ['note']);
  await m.settle();
  assert.equal(card.now.text, 'Note. More.');
  m.stop();
});

test('a text opened again at once is never empty', async () => {
  const card = { now: flat('Hello') }, m = meeting(card, 2), h = editor(m.guests[1], card.now), first = editor(m.guests[0], card.now);
  await m.settle();
  h.at = 5; h.type(' you');
  m.waiting.shift()(); await null; await null;
  first.line.close();
  const g = editor(m.guests[0], card.now), { line } = g;
  await m.settle();
  assert.equal(g.now.text, 'Hello you');
  assert.equal(line.close().text, 'Hello you');
  m.stop();
});

test('nonsense in place of a change harms nothing', async () => {
  const card = { now: flat('safe') }, m = meeting(card, 1), g = editor(m.guests[0], card.now);
  await m.settle();
  const warn = console.warn; console.warn = () => {};
  for (const up of ['AAAA', '!!', 'x'.repeat(50), 7, null]) m.host.heard({ t: 'text', at: '', id: 'note', up }, 'p0');
  await m.settle();
  console.warn = warn;
  g.at = 4; g.type('!');
  await m.settle();
  g.line.close();
  await m.settle();
  assert.equal(card.now.text, 'safe!');
  m.stop();
});

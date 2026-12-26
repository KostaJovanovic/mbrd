// The wallpaper at Softish (research/wallpaper-graphics-2026-10-20.md): the
// family a palette picks, the tones, the stable pick, the board record, and
// every picture's files held to what ui/wallpaper-photos.ts says of them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { customLayout, customNumber, entrance, FAMILIES, FAMILY_ACCENT, PALETTE_PIECE, PIECES, edgeShare, familyOf, kindOf, kindOfPart, nudge, wallpaperTones, phoneFit, phoneShare, PHONE_ALONG, photoName, photoURL, pieceByName, pieceFor, piecesFrom, tierSwitch, TONES, growAbout, refit, restingAt, slideShare, TRAY, trayOf } from '../web/assets/js/ui/wallpaper-pieces.ts';
import { MAX_CUSTOM_PARTS } from '../web/assets/js/board-model.ts';
import { PHOTOS } from '../web/assets/js/ui/wallpaper-photos.ts';
import { PHONE } from '../web/assets/js/ui/wallpaper-phone.ts';
import { normalizeWallpaper } from '../web/assets/js/board-schema.ts';
import { oklch, parseHex } from '../web/assets/js/color.ts';

const WEB = join(import.meta.dirname, '..', 'web');
const lch = h => oklch(...parseHex(h));

test('a palette picks its family by its accent', () => {
  assert.equal(familyOf(lch('#3f7a3a')), 'green');
  assert.equal(familyOf(lch('#2f5fb3')), 'blue');
  assert.equal(familyOf(lch('#c2402f')), 'red');
  assert.equal(familyOf(lch('#7a4bb0')), 'purple');
  assert.equal(familyOf(lch('#808080')), 'grey');
  assert.equal(familyOf(lch('#111111')), 'black');
  for (const hex of ['#ffd400', '#f08a24', '#f4a6c0', '#7a5230', '#fafafa']) {
    assert.ok(FAMILIES.includes(familyOf(lch(hex))), hex);
  }
});

test('the debug row\'s colour for each family lands in that family', () => {
  for (const f of FAMILIES) assert.equal(familyOf(lch(FAMILY_ACCENT[f])), f, FAMILY_ACCENT[f]);
});

test('the tones sink from the paper in the light and stay low-key in the dark', () => {
  const paper = lch('#e9edd8'), accent = lch('#3f7a3a');
  const light = wallpaperTones(paper, accent, false);
  for (const t of [...TONES, 'eye']) assert.match(light[t], /^#[0-9a-f]{6}$/, t);
  const L = TONES.map(t => lch(light[t]).L);
  assert.ok(L[0] > paper.L, 'the highlight is above the paper');
  for (let i = 1; i < L.length; i++) assert.ok(L[i] < L[i - 1], `tone ${TONES[i]} deeper than the one before`);
  const dark = wallpaperTones(lch('#23271d'), accent, true);
  const D = TONES.map(t => lch(dark[t]).L);
  assert.ok(D[0] > D[5], 'the dark set still runs from highlight to shade');
  assert.ok(D.every(v => v < 0.55), 'and stays low-key');
});

test('a board lands on the same arrangement every time, inside its family', () => {
  for (const family of FAMILIES) {
    const n = pieceFor('brd-abc', family);
    assert.equal(pieceFor('brd-abc', family), n);
    assert.ok(n >= 1 && n <= PIECES[family], `${family}: ${n}`);
  }
});

test('every piece has a name to be chosen by, and only real pieces can be chosen', () => {
  const all = FAMILIES.flatMap(f => Array.from({ length: PIECES[f] }, (_, i) => `${f}-${i + 1}`));
  assert.deepEqual(Object.keys(PHOTOS).sort(), [...all].sort());
  for (const name of all) assert.ok(pieceByName(name), name);
  for (const bad of ['', 'pink', 'pink-0', 'pink-99', 'teal-1', 'pink-1x', '../pink-1']) assert.equal(pieceByName(bad), null, bad);
});

test('no two pictures are called the same on screen', () => {
  const names = Object.keys(PHOTOS).map(photoName);
  assert.equal(new Set(names).size, names.length);
  assert.deepEqual(names.filter(n => n.startsWith('Magnolia')), ['Magnolia-1', 'Magnolia-2', 'Magnolia-3', 'Magnolia twigs']);
});

test('a palette starts on a piece that exists', () => {
  assert.deepEqual({ ...PALETTE_PIECE }, { '': 'orange-1', papyrus: 'orange-1', neutral: 'white-1', absinthe: 'green-1', tearose: 'pink-7', orca: 'blue-5' });
  for (const name of Object.values(PALETTE_PIECE)) assert.ok(pieceByName(name), name);
});

test('the zoom decides how much of the window each side takes', () => {
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  assert.ok(near(edgeShare(1), 0.1), 'a tenth each at 100%');
  assert.ok(near(edgeShare(0.8), 0.2));
  assert.equal(edgeShare(1.2), 0, 'gone at 120%');
  assert.equal(edgeShare(3), 0);
  assert.ok(near(edgeShare(0.6), 0.3));
  assert.equal(edgeShare(0.1), 0.3, 'never more than 30%');
});

test("a phone's corners are almost gone at 60% and gone at 100%", () => {
  assert.equal(phoneShare(0.1), 1);
  assert.equal(phoneShare(0.2), 1);
  assert.ok(phoneShare(0.6) > 0 && phoneShare(0.6) < 0.3);
  assert.equal(phoneShare(1), 0);
  assert.equal(phoneShare(3), 0);
});

test('a pan nudges a part,and one cut off at an edge never leaves it', () => {
  assert.equal(nudge(10, 20, 120, 800, 16), 10, 'hanging free');
  assert.equal(nudge(10, -5, 900, 800, 16), 5, 'held at both ends');
  assert.equal(nudge(0, -50, 120, 800, 16), 0, 'enough past the edge already');
  for (const by of [-16, 0, 16]) {
    assert.ok(nudge(by, 0, 200, 800, 16) <= 0, 'its cut side stays past the near edge');
    assert.ok(800 + nudge(by, 500, 800, 800, 16) >= 800, 'and the far one');
    assert.equal(nudge(by, 0, 200, 800, 16), by - 16, 'and it still moves all the way');
  }
  assert.equal(nudge(9, 0, 200, 800, 0), 0, 'one put there by hand does not come in');
});

/** A corner of a place by hand, on the sheet. */
const cornerAt = ([x, y, w, turn], shape, sx, sy) => {
  const a = turn * Math.PI / 180, dx = sx * w / 2, dy = sy * w / shape / 2;
  return [x + w / 2 + dx * Math.cos(a) - dy * Math.sin(a), y + w / shape / 2 + dx * Math.sin(a) + dy * Math.cos(a)];
};

test('a built-in part copied by hand lies where it had come to rest', () => {
  const part = [-20, 100, 200, 300, 0, 360, 0, 1], shape = 200 / 300;
  assert.deepEqual(restingAt(part, 0), [-20, 100, 200, 0]);
  // Its top right corner, turned about the pivot, is the copy's own.
  const a = 3 * Math.PI / 180, dx = 180, dy = 100 - 360;
  const [x, y] = cornerAt(restingAt(part, 3), shape, 1, -1);
  assert.ok(Math.hypot(x - (dx * Math.cos(a) - dy * Math.sin(a)), y - (360 + dx * Math.sin(a) + dy * Math.cos(a))) < 1e-9);
});

test('a picture is sized and turned about the point it is held at', () => {
  const at = [100, 200, 80, 10], shape = 0.5, [x, y] = cornerAt(at, shape, -1, 1), root = { x, y };
  const next = growAbout(at, shape, root, 1.5, 25);
  assert.equal(next[2], 120);
  assert.equal(next[3], 35);
  const [X, Y] = cornerAt(next, shape, -1, 1);
  assert.ok(Math.hypot(X - x, Y - y) < 1e-9, 'which stays where it was');
});

test('a cut-out trimmed anew leaves the rest of its picture where it was', () => {
  const was = { x: 40, y: 20, w: 200, h: 100 }, now = { x: 90, y: 20, w: 120, h: 140 }, at = [100, 200, 80, 25];
  // Where a point of the photo falls on the sheet, the picture lying as `place` says.
  const seen = (place, box, flip, px, py) => cornerAt(place, box.w / box.h, (px - box.x - box.w / 2) / (box.w / 2) * (flip ? -1 : 1), (py - box.y - box.h / 2) / (box.h / 2));
  for (const flip of [false, true]) {
    const next = refit(at, flip, was, now);
    for (const [px, py] of [[100, 50], [200, 110]]) {
      const [x, y] = seen(at, was, flip, px, py), [X, Y] = seen(next, now, flip, px, py);
      assert.ok(Math.hypot(X - x, Y - y) < 1e-9, `${px},${py} ${flip}`);
    }
  }
});

test('the editor\'s tray has a kind for every built-in picture, and none is empty', () => {
  const kinds = Object.keys(PHOTOS).map(trayOf);
  for (const kind of TRAY) assert.ok(kinds.filter(k => k === kind).length > 1, kind);
  assert.deepEqual(['grey-2', 'orange-2', 'pink-3', 'brown-1'].map(trayOf), ['Stones', 'Feathers', 'Flowers', 'Leaves']);
});

test('a picture comes in as the kind of thing it is', () => {
  const kinds = { stem: ['orange-1', 'green-1', 'blue-5', 'black-5', 'purple-6', 'brown-4'], stone: ['green-5', 'red-2', 'yellow-2', 'brown-3'], drift: ['orange-7', 'pink-1', 'yellow-3', 'orange-2'], own: ['custom-1', 'toString'] };
  for (const [kind, names] of Object.entries(kinds)) for (const name of names) assert.equal(kindOf(name), kind, name);
  const tulips = PHOTOS['black-5'][2], wisteria = PHOTOS['purple-6'][2];
  assert.equal(entrance('stem', tulips[3], 3, 0).from, '0, 30%', 'one that stands on the foot comes up from it');
  assert.equal(entrance('stem', wisteria[0], 0, 0).from, '0, -30%', 'one that hangs from the top comes down');
  assert.equal(entrance('stem', PHOTOS['blue-5'][2][0], 0, 0).from, '-45%, 0');
});

test('a copy of a built-in picture moves as it did, each part about the same point', () => {
  const copy = (from, i, rest = 0) => ({ asset: 'x', at: restingAt(PHOTOS[from][2][i], rest), stock: true, from: `${from}-${i}` });
  const laid = part => customLayout([PHOTOS[part.from.slice(0, -2)][2][part.from.slice(-1)].slice(2, 4).reduce((w, h) => w / h)], [part]).parts[0];
  for (const [name, i, rest] of [['black-5', 3, 3], ['purple-6', 0, -2], ['blue-5', 1, 2], ['orange-1', 2, 0]]) {
    const was = PHOTOS[name][2][i], now = laid(copy(name, i, rest));
    assert.ok(Math.hypot(now[4] - was[4], now[5] - was[5]) < 1e-6 && now[7] === was[7], name);
    assert.equal(entrance('stem', now, 0, 0).from, entrance('stem', was, 0, 0).from, name);
  }
  assert.deepEqual([copy('green-5', 0), copy('pink-1', 3), { asset: 'x' }, { asset: 'x', from: 'pink-99-1' }].map(kindOfPart), ['stone', 'drift', 'own', 'own']);
  // Cut anew since: another shape has the number, or none has.
  const [x, y, w] = PHOTOS['pink-1'][2][3];
  for (const from of ['pink-1-3', 'pink-1-88']) assert.deepEqual(customLayout([9], [{ asset: 'x', at: [x, y, w, 0], stock: true, from }]).parts[0], [x, y, w, w / 9, 0, y + w / 9 * 0.6, 0, 0]);
});

test('zooming in takes the same share off every part, but one photo cut up goes as one', () => {
  // Reaching 300 and 100 px in, with room for 150: half of each is left.
  const slide = 150 - 300;
  assert.equal(300 + slide * slideShare(true, 300, 300), 150);
  assert.equal(100 + slide * slideShare(true, 100, 300), 50);
  assert.equal(slideShare(false, 100, 300), 1);
  assert.equal(slideShare(true, -20, 300), 0, 'one already past the edge stays there');
});

test('the wallpaper record keeps only what it may', () => {
  const plain = { show: true, middle: false, harsh: false, tone: false, piece: null, customs: [] };
  assert.deepEqual(normalizeWallpaper(undefined), plain);
  assert.deepEqual(normalizeWallpaper({ show: 0, middle: 1, harsh: 'yes', asset: 'nope', tone: 'yes', piece: 7, customs: 'x' }), plain);
  const hash = 'a'.repeat(64), other = 'b'.repeat(64);
  const whole = { show: false, middle: true, harsh: true, tone: true, piece: 'custom-2', customs: [{ n: 2, parts: [{ asset: hash, at: [-20, 40.5, 300, -90], flip: true }, { asset: other, stock: true, from: 'pink-1-3' }] }] };
  assert.deepEqual(normalizeWallpaper(whole), whole);
  for (const p of [{ from: 'pink-1-3' }, { stock: true, from: '../x' }, { stock: true, from: 7 }]) assert.equal('from' in normalizeWallpaper({ customs: [{ n: 1, parts: [{ asset: hash, ...p }] }] }).customs[0].parts[0], false);
  assert.deepEqual(normalizeWallpaper({ customs: [{ n: 1, parts: [{ asset: hash, stock: 'yes' }] }] }).customs[0].parts, [{ asset: hash }]);
  const cut = photo => normalizeWallpaper({ customs: [{ n: 1, parts: [{ asset: hash, photo }] }] }).customs[0].parts[0];
  assert.deepEqual(cut({ asset: other, x: 12, y: 0 }), { asset: hash, photo: { asset: other, x: 12, y: 0 } });
  assert.deepEqual(cut({ asset: other, x: -5, y: 'far' }), { asset: hash, photo: { asset: other, x: 0, y: 0 } });
  for (const bad of [{ asset: 'nope', x: 1, y: 1 }, other, null]) assert.deepEqual(cut(bad), { asset: hash });
  const junk = [null, { n: 0, parts: [hash] }, { n: 1.5, parts: [hash] }, { n: 3, parts: [] }, { n: 4, parts: ['nope'] }, { n: 5, parts: [hash, 7] }, { n: 5, parts: [other] }];
  assert.deepEqual(normalizeWallpaper({ customs: junk }).customs, [{ n: 5, parts: [{ asset: hash }] }]);
  const bent = [{ asset: hash, at: [1e9, -1e9, 1e9, 999], flip: 1 }, { asset: hash, at: [1, 2, 0, 4] }, { asset: hash, at: [1, NaN, 3, 4] }, { asset: hash, at: 'x' }];
  assert.deepEqual(normalizeWallpaper({ customs: [{ n: 1, parts: bent }] }).customs[0].parts, [{ asset: hash, at: [2000, -2000, 3000, 180] }, { asset: hash }, { asset: hash }, { asset: hash }]);
  assert.equal(normalizeWallpaper({ customs: [{ n: 1, parts: Array(MAX_CUSTOM_PARTS + 20).fill(hash) }] }).customs[0].parts.length, MAX_CUSTOM_PARTS);
});

test('the one picture an older board had is its first own wallpaper, and still on', () => {
  const hash = 'a'.repeat(64);
  const w = normalizeWallpaper({ show: true, asset: hash, tone: true, piece: 'pink-1' });
  assert.deepEqual([w.customs, w.piece, w.tone], [[{ n: 1, parts: [{ asset: hash }] }], 'custom-1', true]);
  assert.equal('asset' in w, false);
  assert.deepEqual(normalizeWallpaper(w), w, 'and saving it again changes nothing');
});

test('a piece picked by hand is the board\'s, and a new board has none', () => {
  // It was a per-device pref, and every board opened after a choice wore it.
  // A record without the key - every board before it, and a new one - is the
  // palette's pick.
  assert.equal(normalizeWallpaper({ show: true }).piece, null);
  // Shaped like a name or dropped; whether this version has the piece is
  // ui/wallpaper.ts's question, so a newer version's name survives a save.
  assert.equal(normalizeWallpaper({ piece: 'teal-40' }).piece, 'teal-40');
  for (const bad of ['', 'pink', 'Pink-1', 'pink-1; x', '../pink-1', 'p'.repeat(40) + '-1']) {
    assert.equal(normalizeWallpaper({ piece: bad }).piece, null, bad);
  }
});

test('each whimsy tier reads its own wallpaper switch', () => {
  assert.equal(tierSwitch('0'), 'show');
  assert.equal(tierSwitch(1), 'middle');
  assert.equal(tierSwitch('2'), 'harsh');
  for (const off of [undefined, '', 'x', 0.5, 3]) assert.equal(tierSwitch(off), null, String(off));
});

const DIR = join(WEB, 'assets/img/wallpaper');
const filesOf = name => [...PHOTOS[name][2].keys(), undefined].map(i => photoURL(name, i).split('?')[0].split('/').pop());

test('every picture has the files its entry asks for, under the hash it gives, and no file is left over', () => {
  for (const name of Object.keys(PHOTOS)) {
    const hash = createHash('sha256');
    for (const file of filesOf(name)) hash.update(readFileSync(join(DIR, file)));
    // sw.js keeps a picture by its address: new bytes under an old hash never reach anybody.
    assert.equal(hash.digest('hex').slice(0, 8), PHOTOS[name][1], name);
  }
  assert.deepEqual(readdirSync(DIR).sort(), Object.keys(PHOTOS).flatMap(filesOf).sort());
});

test('no picture carries metadata: no EXIF, XMP or colour profile, and no prompt', () => {
  for (const file of readdirSync(DIR)) {
    const bytes = readFileSync(join(DIR, file));
    assert.equal(bytes.toString('latin1', 4, 12), 'ftypavif', file);
    // An AVIF names what it holds in its header: metadata is an `Exif`, `mime` or `uri ` item.
    const header = bytes.toString('latin1', 0, bytes.indexOf('mdat'));
    assert.doesNotMatch(header, /infe[\s\S]{8}(Exif|mime|uri )|rICC|prof/, file);
  }
});

test('a phone has a foot and a top for every picture, of parts that exist', () => {
  assert.deepEqual(Object.keys(PHONE).sort(), Object.keys(PHOTOS).sort());
  for (const [name, ends] of Object.entries(PHONE)) {
    assert.equal(ends.length, 2, name);
    for (const [, , , , parts] of ends) {
      assert.ok(parts.length > 0, name);
      for (const [i] of parts) assert.ok(PHOTOS[name][2][i], `${name} part ${i}`);
    }
  }
});

test('a phone\'s corners stay inside their share of the screen, either way up and in the Feed', () => {
  const boxes = [['canvas', 390, 844], ['canvas', 844, 390], ['canvas', 320, 568], ['feed', 390, 260], ['feed', 844, 293]];
  for (const [on, w, h] of boxes) {
    const along = Math.min(w, on === 'feed' ? 390 : h) * PHONE_ALONG, clear = on === 'feed' ? 8 : 84;
    for (const [name, ends] of Object.entries(PHONE)) {
      const [foot, top] = ends.map((end, n) => ({ end, ...phoneFit(end, n ? 'top' : 'foot', on, { w, h, along, clear }) }));
      const what = `${name} on ${on} ${w}x${h}`;
      const up = h - (foot.at + foot.end[2] * foot.k), down = top.at + top.end[3] * top.k;
      assert.ok(foot.k > 0 && top.k > 0, what);
      assert.ok(up <= along + 0.5 && down <= along + 0.5, `${what}: ${up.toFixed()} and ${down.toFixed()} of ${along}`);
      assert.ok(up > 0 && down > 0, `${what}: something shows`);
      assert.ok(up + down <= h, `${what}: the ends do not meet`);
      assert.ok(foot.end[1] * foot.k <= w / 2 && top.end[1] * top.k <= w / 2, `${what}: nor do the sides`);
    }
  }
});

test('a board\'s own pictures each get a place, however many and whatever their shape', () => {
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9, 13, 20, MAX_CUSTOM_PARTS]) {
    for (const shape of [0.2, 0.7, 1, 1.6, 5]) {
      const { parts, phone } = customLayout(Array(n).fill(shape));
      const what = `${n} of shape ${shape}`;
      assert.equal(parts.length, n, what);
      for (const [x, , w, h] of parts) {
        assert.ok(Math.abs(w / h - shape) < 0.01, `${what}: not stretched`);
        assert.ok(x + w > 40 && x + w <= 640, `${what}: on the sheet, not across the board (${x + w})`);
      }
      assert.ok(parts[0][1] + parts[0][3] >= 1000, `${what}: the big one reaches the foot`);
      for (const [n2, end] of phone.entries()) {
        const { k, at } = phoneFit(end, n2 ? 'top' : 'foot', 'canvas', { w: 390, h: 844, along: 234, clear: 84 });
        const reach = n2 ? at + end[3] * k : 844 - (at + end[2] * k);
        assert.ok(reach > 20 && reach <= 234.5, `${what}: ${reach} on a phone`);
      }
    }
  }
  assert.deepEqual([customNumber('custom-12'), customNumber('pink-1'), customNumber(null)], [12, 0, 0]);
});

test('a picture put by hand stays there, turned and flipped on a phone too, and the rest find places', () => {
  const asset = 'a'.repeat(64);
  const { parts, phone } = customLayout([1, 2, 0.5], [{ asset }, { asset, at: [10, 20, 200, 90], flip: true }, { asset, at: [0, 800, 100, 0] }]);
  assert.deepEqual(parts[1].slice(0, 4), [10, 20, 200, 100]);
  assert.equal(parts[1][7], 0, 'and it rests as it was left');
  assert.deepEqual(parts[0], customLayout([1, 2, 0.5]).parts[0]);
  const [foot, top] = phone;
  assert.deepEqual(top[4], [[1, 10, 20, 200, 100, 90, 2]], 'the highest is the top');
  assert.deepEqual([top[1], top[2], top[3]].map(Math.round), [160, -30, 170], 'as far as it reaches turned');
  assert.deepEqual(foot[4].map(p => p[0]), [2, 0]);
  // Put wholly past the edge, it still has a size.
  const [gone] = customLayout([1], [{ asset, at: [-500, 0, 100, 0] }]).phone;
  assert.ok(phoneFit(gone, 'foot', 'canvas', { w: 390, h: 844, along: 234, clear: 84 }).k > 0);
});

test('the chooser shows every picture once, the board\'s own family first', () => {
  for (const family of FAMILIES) {
    const list = piecesFrom(family);
    assert.deepEqual([...list].sort(), Object.keys(PHOTOS).sort());
    assert.equal(list[0], `${family}-1`);
  }
});

// Cover art out of the three container formats.
//
// Built rather than fixtured: a checked-in .mp3 would be a copyrighted file
// just to test header handling, and each builder here is the format's own
// spec written forwards, so a failure points at the parser. The pictures are
// real magic bytes only - coverArt() sniffs them rather than trusting the
// tag's MIME field.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { audioTags, coverArt, mayHaveArt, streamDuration } from '../web/assets/js/import/artwork.ts';
import { opusHead, opusTags, pager } from '../web/assets/js/optimize/opus.ts';
import { be32 } from './helpers.js';

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------

const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 2, 3]);
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6]);

const bytes = (...parts) => {
  const flat = parts.flatMap(p => (typeof p === 'string' ? [...p].map(c => c.charCodeAt(0)) : [...p]));
  return Uint8Array.from(flat);
};
const be24 = n => [(n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const syncsafe = n => [(n >>> 21) & 0x7f, (n >>> 14) & 0x7f, (n >>> 7) & 0x7f, n & 0x7f];

const audio = (data, name) => new File([data], name);

/** An ID3v2 tag with one APIC frame, followed by a little fake audio. */
function mp3({ major = 3, mime = 'image/jpeg', pic = JPEG, desc = '', enc = 0, tagUnsync = false } = {}) {
  const descBytes = enc === 1
    ? [...[...desc].flatMap(c => [c.charCodeAt(0), 0]), 0, 0]
    : [...[...desc].map(c => c.charCodeAt(0)), 0];
  const body = major <= 2
    ? bytes([enc], mime === 'image/png' ? 'PNG' : 'JPG', [3], descBytes, pic)
    : bytes([enc], mime, [0], [3], descBytes, pic);
  const frame = major <= 2
    ? bytes('PIC', be24(body.length), body)
    : bytes('APIC', major === 4 ? syncsafe(body.length) : be32(body.length), [0, 0], body);
  const tagBody = tagUnsync ? unsync(frame) : frame;
  return bytes(
    'ID3', [major, 0], [tagUnsync ? 0x80 : 0], syncsafe(tagBody.length),
    tagBody,
    [0xff, 0xfb, 0x90, 0x00],       // where the audio would start
  );
}

/** An ID3v2.3 tag around frames already written. */
const id3Of = frames => Buffer.concat([bytes('ID3', [3, 0, 0], syncsafe(frames.length)), frames]);

/** Insert the 0x00 that unsynchronisation puts after every 0xFF. */
function unsync(b) {
  const out = [];
  for (const v of b) { out.push(v); if (v === 0xff) out.push(0); }
  return Uint8Array.from(out);
}

/** A FLAC stream: STREAMINFO, then a PICTURE block, then the last block. */
function flac({ pic = PNG, mime = 'image/png', last = false } = {}) {
  const picBlock = bytes(
    be32(3),                                    // picture type: front cover
    be32(mime.length), mime,
    be32(0),                                    // no description
    be32(600), be32(600), be32(24), be32(0),    // w, h, depth, colours
    be32(pic.length), pic,
  );
  return bytes(
    'fLaC',
    [0], be24(34), new Uint8Array(34),          // STREAMINFO, contents irrelevant
    [last ? 0x86 : 0x06], be24(picBlock.length), picBlock,
    ...(last ? [] : [[0x81], be24(2), [0, 0]]), // a last block after the picture
  );
}

/** An atom: size, name, payload. */
const atom = (name, ...payload) => {
  const body = bytes(...payload);
  return bytes(be32(body.length + 8), name, body);
};

/** An MP4 whose moov sits *after* the audio, as a streaming-ready file does. */
function m4a({ pic = JPEG, moovLast = true } = {}) {
  const covr = atom('covr', atom('data', be32(13), be32(0), pic));
  const moov = atom('moov', atom('udta', atom('meta', be32(0), atom('ilst', covr))));
  const ftyp = atom('ftyp', 'M4A ', be32(0), 'M4A ');
  const mdat = atom('mdat', new Uint8Array(64));
  return moovLast ? bytes(ftyp, mdat, moov) : bytes(ftyp, moov, mdat);
}

// ---------------------------------------------------------------------------
// ID3v2
// ---------------------------------------------------------------------------

test('finds a JPEG in an ID3v2.3 APIC frame', async () => {
  const art = await coverArt(audio(mp3(), 'song.mp3'));
  assert.ok(art, 'no art found');
  assert.equal(art.type, 'image/jpeg');
  assert.equal(art.name, 'cover.jpg');
  assert.deepEqual(new Uint8Array(await art.arrayBuffer()), JPEG);
});

test('reads v2.2, v2.3 and v2.4 alike', async () => {
  for (const major of [2, 3, 4]) {
    const art = await coverArt(audio(mp3({ major }), 'song.mp3'));
    assert.ok(art, `v2.${major} found nothing`);
    assert.deepEqual(new Uint8Array(await art.arrayBuffer()), JPEG, `v2.${major} got the wrong bytes`);
  }
});

test('steps over a description, in latin1 and in UTF-16', async () => {
  // The terminator is a null in the description's own encoding, so UTF-16 ends
  // on a zero pair, not a single zero byte - getting this wrong slices the picture.
  for (const enc of [0, 1]) {
    const art = await coverArt(audio(mp3({ enc, desc: 'front cover' }), 'song.mp3'));
    assert.ok(art, `encoding ${enc} found nothing`);
    assert.deepEqual(new Uint8Array(await art.arrayBuffer()), JPEG, `encoding ${enc} mis-sliced`);
  }
});

test('undoes tag-level unsynchronisation', async () => {
  // A JPEG begins 0xFF 0xD8 - a parser that ignores the unsync flag returns
  // bytes that aren't a picture.
  const art = await coverArt(audio(mp3({ tagUnsync: true }), 'song.mp3'));
  assert.ok(art, 'no art found');
  assert.deepEqual(new Uint8Array(await art.arrayBuffer()), JPEG);
});

test('believes the bytes, not the tag, about what the picture is', async () => {
  // 'image/png' declared over JPEG data. Real files get this wrong constantly.
  const art = await coverArt(audio(mp3({ mime: 'image/png', pic: JPEG }), 'song.mp3'));
  assert.equal(art.type, 'image/jpeg');
});

test('a tag with no picture in it yields nothing', async () => {
  const tag = bytes('ID3', [3, 0], [0], syncsafe(20), 'TIT2', be32(6), [0, 0], [0], 'hello');
  assert.equal(await coverArt(audio(tag, 'song.mp3')), null);
});

test('an extended header in front of the frames is stepped over, in v2.3 and v2.4', async () => {
  // Flag 0x40: the walk must not read the extended header as a frame.
  for (const major of [3, 4]) {
    const plain = mp3({ major });
    const frames = plain.subarray(10, plain.length - 4);
    // v2.3: a plain size that leaves out its own four bytes, then six bytes.
    // v2.4: a syncsafe size of the whole, then one flag byte count and one flag byte.
    const ext = major === 3 ? bytes(be32(6), [0, 0], be32(0)) : bytes(syncsafe(6), [1], [0]);
    const tag = bytes('ID3', [major, 0], [0x40], syncsafe(ext.length + frames.length), ext, frames, [0xff, 0xfb, 0x90, 0x00]);
    const art = await coverArt(audio(tag, 'song.mp3'));
    assert.ok(art, `v2.${major} with an extended header found nothing`);
    assert.deepEqual(new Uint8Array(await art.arrayBuffer()), JPEG);
  }
});

test('an ID3 tag claiming more than the file holds is broken, not a question', async () => {
  // 200 MB claimed in a file of a few dozen bytes: nobody is asked to allow it.
  const lie = mp3();
  lie.set(syncsafe(200 * 1024 * 1024), 6);
  assert.equal(await coverArt(audio(lie, 'song.mp3')), null);
});

// ---------------------------------------------------------------------------
// FLAC
// ---------------------------------------------------------------------------

test('a FLAC picture block running past the file is broken, not a question', async () => {
  const lie = flac();
  lie.set(be24(0xfffff0), 4 + 4 + 34 + 1);
  assert.equal(await coverArt(audio(lie, 'song.flac')), null);
});

test('finds a PNG in a FLAC PICTURE block', async () => {
  const art = await coverArt(audio(flac(), 'song.flac'));
  assert.ok(art, 'no art found');
  assert.equal(art.type, 'image/png');
  assert.equal(art.name, 'cover.png');
  assert.deepEqual(new Uint8Array(await art.arrayBuffer()), PNG);
});

test('a FLAC picture in the last block is still found', async () => {
  const art = await coverArt(audio(flac({ last: true }), 'song.flac'));
  assert.ok(art, 'the last-block flag ended the walk too early');
});

test('a FLAC with no picture yields nothing', async () => {
  const plain = bytes('fLaC', [0x80], be24(34), new Uint8Array(34));
  assert.equal(await coverArt(audio(plain, 'song.flac')), null);
});

// ---------------------------------------------------------------------------
// MP4
// ---------------------------------------------------------------------------

test('finds a covr atom with the moov at the end of the file', async () => {
  // Anything written for streaming puts moov after the audio, so a
  // front-only reader finds nothing.
  const art = await coverArt(audio(m4a({ moovLast: true }), 'song.m4a'));
  assert.ok(art, 'no art found');
  assert.equal(art.type, 'image/jpeg');
  assert.deepEqual(new Uint8Array(await art.arrayBuffer()), JPEG);
});

test('finds it with the moov at the front too', async () => {
  const art = await coverArt(audio(m4a({ moovLast: false }), 'song.m4a'));
  assert.ok(art, 'no art found');
});

test('an MP4 with no covr yields nothing', async () => {
  const bare = bytes(atom('ftyp', 'M4A ', be32(0), 'M4A '), atom('mdat', new Uint8Array(32)));
  assert.equal(await coverArt(audio(bare, 'song.m4a')), null);
});

// ---------------------------------------------------------------------------
// Refusing
// ---------------------------------------------------------------------------

test('Optimize can carry the tags and the cover of an Ogg, a WAV, an AIFF and an oversized ID3 tag', async () => {
  // A cover long enough to spill the comments over several pages.
  const pic = bytes(PNG, new Uint8Array(200_000));
  const block = bytes(be32(3), be32(9), 'image/png', be32(0), be32(0), be32(0), be32(0), be32(0), be32(pic.length), pic);
  const ogg = head => {
    const out = pager();
    out.packet(opusHead(2), 0); out.page();
    out.packet(bytes(head, opusTags([['ARTIST', 'Somebody']], Buffer.from(block).toString('base64')).subarray(8)), 0);
    out.page(true);
    return out.done();
  };
  for (const head of ['OpusTags', '\x03vorbis']) {
    const file = audio(ogg(head), 'song.ogg');
    assert.deepEqual(await audioTags(file), [['ARTIST', 'Somebody']], head);
    assert.equal((await coverArt(file)).size, pic.length);
  }

  const le = n => be32(n).reverse();
  const id3 = id3Of(bytes('TIT2', be32(6), [0, 0], '\0Title'));
  const info = bytes('INFO', 'IART', le(8), 'Someone\0', 'INAM', le(3), [0x43, 0xe9, 0], [0]);
  const wav = (...chunks) => audio(bytes('RIFF', le(0), 'WAVE', 'data', le(3), [1, 2, 3, 0], ...chunks), 'a.wav');
  assert.deepEqual(await audioTags(wav('LIST', le(info.length), info)), [['ARTIST', 'Someone'], ['TITLE', 'C\u00e9']]);
  assert.deepEqual(await audioTags(wav('id3 ', le(id3.length), id3)), [['TITLE', 'Title']]);
  assert.deepEqual(await audioTags(audio(bytes('FORM', be32(0), 'AIFF', 'ID3 ', be32(id3.length), id3), 'a.aiff')), [['TITLE', 'Title']]);

  const big = 13 << 20;
  const art = Buffer.concat([bytes('APIC', be32(big), [0, 0], [0], 'image/jpeg', [0, 3, 0], JPEG), Buffer.alloc(big - 14 - JPEG.length)]);
  const mp3 = new Blob([id3Of(Buffer.concat([bytes('TIT2', be32(6), [0, 0], '\0Title'), art]))]);
  assert.deepEqual(await audioTags(mp3, true), [['TITLE', 'Title']]);
  assert.equal((await coverArt(mp3, true)).type, 'image/jpeg');
});

test('an Ogg cut short or a chunk past the end of a WAV is no tags, not a hang', async () => {
  const cut = pager();
  cut.packet(opusHead(2), 0); cut.page();
  assert.deepEqual(await audioTags(new Blob([cut.done()])), []);
  assert.deepEqual(await audioTags(new Blob([bytes('RIFF', be32(0), 'WAVE', 'LIST', [255, 255, 255, 255], 'INFO', 'IART', [255, 255, 255, 255])])), []);
});

test('nothing at all is not an error', async () => {
  // Every path answers null rather than throwing - most audio carries no art,
  // and "no cover" is ordinary, not a failure.
  for (const junk of [new Uint8Array(0), new Uint8Array(4), bytes('not a music file at all')]) {
    assert.equal(await coverArt(audio(junk, 'song.mp3')), null);
  }
});

test('a picture the browser cannot draw is refused', async () => {
  // A TIFF, declared as one - sniffing doesn't recognise it, so it never
  // mounts as a broken image.
  const tiff = Uint8Array.from([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 2, 3, 4, 5, 6]);
  const art = await coverArt(audio(mp3({ mime: 'image/tiff', pic: tiff }), 'song.mp3'));
  assert.equal(art, null);
});

test('only the extensions that can carry art are worth reading', () => {
  for (const name of ['a.mp3', 'a.m4a', 'a.flac', 'A.MP3']) {
    assert.ok(mayHaveArt(name), `${name} should be worth a look`);
  }
  for (const name of ['a.wav', 'a.ogg', 'a.png', 'a']) {
    assert.ok(!mayHaveArt(name), `${name} should not be read at all`);
  }
});

// ---------------------------------------------------------------------------
// ADTS  -  the duration of a raw .aac
// ---------------------------------------------------------------------------
//
// The one reader here that walks the audio rather than metadata - a browser
// would otherwise supply this badly. Frames built forwards from the spec, so
// the numbers below are checkable arithmetic, not a fixture.

/** One ADTS frame: a 7-byte header stating its own length, then filler. */
function adts({ len = 200, rate = 4, blocks = 1 } = {}) {
  const b = new Uint8Array(len);
  b[0] = 0xff;
  b[1] = 0xf1;                                  // sync, MPEG-4, layer 00, no CRC
  b[2] = (1 << 6) | (rate << 2);                // AAC-LC, sampling frequency index
  b[3] = (len >> 11) & 0x03;
  b[4] = (len >> 3) & 0xff;
  b[5] = ((len & 0x07) << 5) | 0x1f;
  b[6] = 0xfc | (blocks - 1);
  return b;
}

/** `n` frames of `len` bytes, as a file. */
const aac = (n, opts = {}) =>
  audio(bytes(...Array.from({ length: n }, () => adts(opts))), 'song.aac');

/** What `n` blocks of 1024 samples come to at 44100 Hz. */
const secs = n => (n * 1024) / 44100;

/**
 * Seconds against seconds. The walk sums frame by frame so a stream can
 * change rate mid-file, at the cost of a microsecond over an hour versus one
 * division - not what these tests are claiming.
 */
const lasts = async (file, want, what = '') =>
  assert.ok(Math.abs(await streamDuration(file) - want) < 1e-6,
    `${what || 'stream'} should last ${want}s`);

test('counts the frames of a raw AAC stream', async () => {
  await lasts(aac(100), secs(100));
});

test('a frame straddling the read window is not split', async () => {
  // 1.6 MB against a 256 KB window - the walk re-reads six times, and every
  // boundary lands mid-frame.
  await lasts(aac(4000, { len: 400 }), secs(4000));
});

test('a variable bitrate is counted, not extrapolated', async () => {
  // Why this reader exists: an engine extrapolating from the near-empty front
  // frames gets the length badly wrong.
  const quiet = Array.from({ length: 50 }, () => adts({ len: 12 }));
  const loud = Array.from({ length: 250 }, () => adts({ len: 900 }));
  await lasts(audio(bytes(...quiet, ...loud), 'song.aac'), secs(300));
});

test('a frame carrying two blocks counts as two', async () => {
  await lasts(aac(50, { blocks: 2 }), secs(100));
});

test('the sampling rate is read per frame', async () => {
  // 22050 then 44100, as a concatenated stream looks - why the sum isn't one
  // division at the end.
  const slow = Array.from({ length: 100 }, () => adts({ rate: 7 }));
  const fast = Array.from({ length: 100 }, () => adts({ rate: 4 }));
  const want = (100 * 1024) / 22050 + (100 * 1024) / 44100;
  await lasts(audio(bytes(...slow, ...fast), 'song.aac'), want);
});

test('a tag in front of the audio is stepped over', async () => {
  const tag = bytes('ID3', [4, 0, 0], [0, 0, 0, 40], new Uint8Array(40));
  const frames = Array.from({ length: 100 }, () => adts());
  await lasts(audio(bytes(tag, ...frames), 'song.aac'), secs(100));
});

test('a trailer ends the walk without losing the count', async () => {
  // A trailing ID3v1 tag, plus a last frame cut off mid-way.
  const frames = Array.from({ length: 100 }, () => adts());
  const v1 = bytes('TAG', new Uint8Array(125));
  await lasts(audio(bytes(...frames, v1), 'song.aac'), secs(100), 'a tagged stream');
  await lasts(audio(bytes(...frames, adts().subarray(0, 3)), 'song.aac'), secs(100),
    'a truncated stream');
});

test('anything that is not a raw stream answers null', async () => {
  // Null, not zero: the caller falls back to the engine, and each of these is
  // a file whose container states a duration the engine reads instead.
  const cases = {
    'an MP3 frame': bytes([0xff, 0xfb, 0x90, 0x00], new Uint8Array(1000)),
    'an MP4': m4a(),
    'a FLAC': flac(),
    'an ID3 tag with no audio after it': bytes('ID3', [4, 0, 0], [0, 0, 0, 0], new Uint8Array(64)),
    'nothing at all': new Uint8Array(0),
    'a run of 0xff': new Uint8Array(4096).fill(0xff),
    'a stream too short to be sure of': bytes(...Array.from({ length: 3 }, () => adts())),
  };
  for (const [what, data] of Object.entries(cases)) {
    assert.equal(await streamDuration(audio(data, 'song.aac')), null, what);
  }
});

test('a header that names no sampling rate is refused', async () => {
  // Indices 13-15 are reserved - a frame claiming one can't be counted, and
  // half a count is worse than none.
  assert.equal(await streamDuration(aac(20, { rate: 13 })), null);
});

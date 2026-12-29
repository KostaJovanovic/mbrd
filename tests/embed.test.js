// The only string in this app that is allowed to become an iframe src.
//
// A .mbrd is hand-editable, so the id is checked, not trusted - the whole
// security story is a fixed src template with one hole, and this decides
// what may go in it. Everything below is "this is a video" or it isn't.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  youTubeId, spotifyRef, embedFor, iframeURL,
} from '../web/assets/js/canvas/embed.ts';
import { followEmbed, spotifySaid, youTubeSaid } from '../web/assets/js/canvas/embed-player.ts';
import { nowPlaying, registeredPlayers, releasePlayers } from '../web/assets/js/canvas/audio.ts';
import { linkURL } from '../web/assets/js/canvas/links.ts';

const id = s => youTubeId(new URL(s));
const sp = s => spotifyRef(new URL(s));

test('the four shapes that carry a video id', () => {
  assert.equal(id('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(id('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(id('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(id('https://www.youtube.com/embed/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
});

test('the host is matched exactly, not by containment', () => {
  // Rejects domains that merely end with or contain youtube.com.
  assert.equal(id('https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(id('https://notyoutube.com/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(id('https://evil.test/youtube.com/watch?v=dQw4w9WgXcQ'), null);
});

test('www, m and music are the same site; nothing else is', () => {
  assert.equal(id('https://youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(id('https://m.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(id('https://music.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(id('https://gaming.youtube.com/watch?v=dQw4w9WgXcQ'), null);
});

test('a timestamp on the link becomes the start of the player, bounded', () => {
  const src = s => embedFor(new URL(s)).src;
  assert.equal(src('https://youtu.be/dQw4w9WgXcQ?t=90'), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?enablejsapi=1&start=90');
  assert.equal(src('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s'), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?enablejsapi=1&start=90');
  assert.equal(src('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1h0m5s'), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?enablejsapi=1&start=3605');
  assert.equal(src('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?enablejsapi=1');
  // Only digits reach the src, and nothing past a day.
  assert.equal(src('https://youtu.be/dQw4w9WgXcQ?t=90%26autoplay%3D1'), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?enablejsapi=1');
  assert.equal(src('https://youtu.be/dQw4w9WgXcQ?t=999999'), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?enablejsapi=1');
  assert.equal(embedFor(new URL('https://youtu.be/dQw4w9WgXcQ?t=42')).page, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s');
});

test('a page on the site that is not a video stays a link', () => {
  assert.equal(id('https://www.youtube.com/'), null);
  assert.equal(id('https://www.youtube.com/@somebody'), null);
  assert.equal(id('https://www.youtube.com/playlist?list=PL1234567890'), null);
  assert.equal(id('https://www.youtube.com/watch?list=PL1234567890'), null);
});

test('an id is eleven characters of base64url and nothing else', () => {
  assert.equal(id('https://youtu.be/short'), null, 'too short');
  assert.equal(id('https://youtu.be/waytoolongtobeanid'), null, 'too long');
  assert.equal(id('https://youtu.be/dQw4w9WgXc.'), null, 'a dot is not base64url');
  assert.equal(id('https://youtu.be/dQw4w9WgXc/'), null, 'nor an empty segment');
  assert.equal(id('https://youtu.be/'), null);
  assert.equal(id('https://www.youtube.com/watch?v='), null);
});

test('trailing path after a short or an embed is dropped, not rejected', () => {
  assert.equal(id('https://www.youtube.com/shorts/dQw4w9WgXcQ/comments'), 'dQw4w9WgXcQ');
  assert.equal(id('https://www.youtube.com/embed/dQw4w9WgXcQ/anything'), 'dQw4w9WgXcQ');
});

test('extra query parameters do not disturb the id', () => {
  assert.equal(id('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s&list=PL9'), 'dQw4w9WgXcQ');
  assert.equal(id('https://youtu.be/dQw4w9WgXcQ?t=42'), 'dQw4w9WgXcQ');
});

test('nothing at all is not a video', () => {
  assert.equal(youTubeId(null), null);
  assert.equal(youTubeId(undefined), null);
});

// ---------------------------------------------------------------------------
// Spotify
// ---------------------------------------------------------------------------

const TRACK = '24wjVTP6exQrCFuUB6y6VM';

test('the shapes a Spotify share link comes in', () => {
  assert.deepEqual(sp(`https://open.spotify.com/track/${TRACK}`), { kind: 'track', id: TRACK });
  // The `si` is their share tracker and rides on every copied link.
  assert.deepEqual(sp(`https://open.spotify.com/track/${TRACK}?si=41a56cc15dd041bb`),
    { kind: 'track', id: TRACK });
  // What the Share menu's HTML block points at.
  assert.deepEqual(sp(`https://open.spotify.com/embed/track/${TRACK}?utm_source=generator`),
    { kind: 'track', id: TRACK });
  // A client in any other language writes a locale in front of the type.
  assert.deepEqual(sp(`https://open.spotify.com/intl-de/track/${TRACK}`),
    { kind: 'track', id: TRACK });
  // Both prefixes at once, which is what an embed of a localised page is.
  assert.deepEqual(sp(`https://open.spotify.com/embed/intl-pt/album/${TRACK}`),
    { kind: 'album', id: TRACK });
});

test('every kind Spotify will embed, and nothing else', () => {
  for (const kind of ['track', 'album', 'playlist', 'artist', 'show', 'episode']) {
    assert.deepEqual(sp(`https://open.spotify.com/${kind}/${TRACK}`), { kind, id: TRACK });
  }
  // A user page, a search, the home page: links, and they stay links.
  assert.equal(sp(`https://open.spotify.com/user/${TRACK}`), null);
  assert.equal(sp('https://open.spotify.com/search/blur'), null);
  assert.equal(sp('https://open.spotify.com/'), null);
});

test('a Spotify id is 22 characters of base62 or it is not one', () => {
  // This decides what may go in the one hole in the src template.
  for (const bad of ['short', TRACK + 'x', TRACK.slice(1), '../../evil', TRACK.slice(0, 21) + '-']) {
    assert.equal(sp(`https://open.spotify.com/track/${bad}`), null, `${bad} was let through`);
  }
});

test('the host is matched exactly for Spotify too', () => {
  assert.equal(sp(`https://open.spotify.com.evil.test/track/${TRACK}`), null);
  assert.equal(sp(`https://notopen.spotify.com/track/${TRACK}`), null);
  assert.equal(sp(`https://spotify.com/track/${TRACK}`), null);
});

// ---------------------------------------------------------------------------
// What a link turns into
// ---------------------------------------------------------------------------

test('a player is described the same way whoever provides it', () => {
  const yt = embedFor(new URL('https://youtu.be/dQw4w9WgXcQ'));
  const spot = embedFor(new URL(`https://open.spotify.com/track/${TRACK}?si=x`));
  for (const spec of [yt, spot]) {
    for (const k of ['provider', 'src', 'page', 'title', 'label', 'hint', 'allow']) {
      assert.equal(typeof spec[k], 'string', `${spec.provider} has no ${k}`);
    }
    assert.equal(typeof spec.playerHeight(256), 'number');
    assert.equal(typeof spec.chrome, 'number');
    assert.equal(typeof spec.minWidth, 'number');
    assert.ok(spec.src.startsWith('https://'), spec.src);
  }
  // The id is the only part of the template src that came from outside;
  // page is the human link, not the embed one. No theme parameter - the
  // default player is the one this card is built around.
  assert.equal(spot.src, `https://open.spotify.com/embed/track/${TRACK}`);
  assert.equal(spot.page, `https://open.spotify.com/track/${TRACK}`);
  assert.equal(yt.src, 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?enablejsapi=1');
});

test('a track asks for the compact player and a playlist for the tall one', () => {
  const track = embedFor(new URL(`https://open.spotify.com/track/${TRACK}`));
  const list = embedFor(new URL(`https://open.spotify.com/playlist/${TRACK}`));
  assert.ok(list.playerHeight(256) > track.playerHeight(256));
  // Flat in the width, unlike a video: the player picks layout from height.
  assert.equal(track.playerHeight(256), track.playerHeight(900));
  // A video is fluid and its height follows the width; Spotify's is not.
  const yt = embedFor(new URL('https://youtu.be/dQw4w9WgXcQ'));
  assert.ok(yt.playerHeight(320) > yt.playerHeight(160));
  // The compact player has a floor a default link is under, so the frame grows
  // to clear the sideways scrollbar. A video has no such floor.
  assert.ok(track.minWidth >= 320, 'a Spotify frame must be wide enough for the compact player');
  assert.equal(yt.minWidth, 0);
});

test('an ordinary link is not a player', () => {
  assert.equal(embedFor(new URL('https://example.com/track/x')), null);
  assert.equal(embedFor(null), null);
});

// ---------------------------------------------------------------------------
// The pasted <iframe>
// ---------------------------------------------------------------------------

const SPOTIFY_BLOCK = '<iframe data-testid="embed-iframe" style="border-radius:12px" '
  + `src="https://open.spotify.com/embed/track/${TRACK}?utm_source=generator&amp;si=14e4" `
  + 'width="100%" height="352" frameBorder="0" allowfullscreen="" loading="lazy"></iframe>';

test('the src comes out of a pasted share block', () => {
  const u = iframeURL(SPOTIFY_BLOCK, linkURL);
  assert.equal(u.hostname, 'open.spotify.com');
  // &amp; is how a generator writes the separator - left encoded, it would
  // make the second parameter part of the first one's value.
  assert.equal(u.searchParams.get('si'), '14e4');
  assert.deepEqual(spotifyRef(u), { kind: 'track', id: TRACK });
});

test('single quotes and a YouTube block work the same way', () => {
  const u = iframeURL("<iframe src='https://www.youtube.com/embed/dQw4w9WgXcQ'></iframe>", linkURL);
  assert.equal(youTubeId(u), 'dQw4w9WgXcQ');
});

test('only an iframe, and only a real src', () => {
  assert.equal(iframeURL('just some text', linkURL), null);
  assert.equal(iframeURL('<iframemalicious src="https://x.test/">', linkURL), null);
  assert.equal(iframeURL('<iframe></iframe>', linkURL), null);
  // The pasted string is searched, never parsed - linkURL's scheme allowlist
  // stands between a share block and an href, as for a typed address.
  assert.equal(iframeURL('<iframe src="javascript:alert(1)"></iframe>', linkURL), null);
  assert.equal(iframeURL('<iframe src="data:text/html,<b>x"></iframe>', linkURL), null);
  // A sentence *about* an iframe is not one.
  assert.equal(iframeURL('look at this <iframe src="https://x.test/"></iframe>', linkURL), null);
});

test('the embed module fetches nothing at import time', async () => {
  // If this module gained a top-level request, loading a board would
  // announce itself before anyone pressed anything - checked, not trusted.
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../web/assets/js/canvas/embed.ts', import.meta.url), 'utf8');
  for (const bad of ['fetch(', 'XMLHttpRequest', 'new Image', 'importScripts', 'navigator.sendBeacon']) {
    assert.ok(!src.includes(bad), `embed.js should not contain ${bad}`);
  }
  // The frame's origin is the no-cookie one, spelt out rather than built.
  assert.ok(src.includes('https://www.youtube-nocookie.com/embed/'));
});

test('what a player says of itself is read, and anything else is nothing', () => {
  const tube = info => youTubeSaid(JSON.stringify({ event: 'infoDelivery', info }));
  assert.deepEqual(tube({ playerState: 1, currentTime: 4.5, duration: 1344 }), { playing: true, at: 4.5, length: 1344, rate: undefined });
  assert.equal(tube({ playerState: 3 }).playing, true, 'buffering is not a pause');
  assert.equal(tube({ playerState: 2 }).playing, false);
  assert.equal('playing' in tube({ currentTime: 'soon', duration: -1 }), false);
  assert.equal(tube({ currentTime: 'soon' }).at, undefined);
  assert.equal(youTubeSaid('not json'), null);
  assert.equal(youTubeSaid({ info: { playerState: 1 } }), null, 'theirs is always text');

  const song = payload => spotifySaid({ type: 'playback_update', payload });
  assert.deepEqual(song({ isPaused: false, position: 3074, duration: 29713 }), { playing: true, at: 3.074, length: 29.713 });
  assert.equal(song({ isPaused: true, position: 0, duration: 0 }).length, undefined, 'not known yet');
  assert.deepEqual(spotifySaid({ type: 'ready' }), {});
  assert.equal(spotifySaid('ready'), null);
});

test('a playing frame is the clip the bar drives, one at a time, until it is let go', t => {
  const page = new EventTarget(), was = {};
  for (const [name, value] of [['addEventListener', page.addEventListener.bind(page)], ['window', globalThis]]) {
    was[name] = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
  }
  t.after(() => { for (const name in was) if (was[name]) Object.defineProperty(globalThis, name, was[name]); else delete globalThis[name]; });
  const frame = src => ({ src, contentWindow: { sent: [], postMessage(m) { this.sent.push(typeof m === 'string' ? JSON.parse(m) : m); } } });
  const says = (f, data, origin = new URL(f.src).origin) =>
    page.dispatchEvent(Object.assign(new Event('message'), { data, origin, source: f.contentWindow }));
  const tube = frame('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?enablejsapi=1'), song = frame('https://open.spotify.com/embed/track/x');
  followEmbed(tube, true, { id: 'tube', type: 'link', meta: {} }, false);
  followEmbed(song, false, { id: 'song', type: 'link', meta: {} }, false);
  t.after(() => releasePlayers({ querySelectorAll: () => [tube, song] }));

  const plays = JSON.stringify({ event: 'infoDelivery', info: { playerState: 1, currentTime: 65, duration: 100 } });
  says(tube, plays, 'https://evil.test');
  assert.equal(nowPlaying(), null, 'only the player\'s own page is heard');
  says(tube, plays);
  assert.equal(nowPlaying().item.id, 'tube');
  assert.ok(nowPlaying().el.currentTime >= 65);

  says(song, { type: 'playback_update', payload: { isPaused: false, position: 1000, duration: 30000 } });
  assert.equal(nowPlaying().item.id, 'song');
  const asked = tube.contentWindow.sent.map(m => m.func);
  assert.equal(asked.at(-1), 'pauseVideo');
  assert.ok(!asked.includes('seekTo'), 'a long video keeps its place');

  releasePlayers({ querySelectorAll: () => [song] });
  assert.equal(nowPlaying(), null);
  assert.equal([...registeredPlayers()].length, 1);
});

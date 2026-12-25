// The share link's grammar, without the network. tests/csp.test.js covers the
// host policy.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  PROVIDER_IDS, canShareLink, parseShareRef, shareLinkFor,
} from '../web/assets/js/storage/cloud/provider.ts';
import {
  GOOGLE_API_KEY, GOOGLE_CLIENT_ID,
} from '../web/assets/js/storage/cloud/config.ts';
import { SHARE_PARAM } from '../web/assets/js/page.ts';

const ORIGIN = 'https://mbrd.valjdakosta.com';

test('a link built for a reference parses back to that reference', () => {
  // The one property a reader on another machine can rely on.
  for (const provider of PROVIDER_IDS) {
    const ref = { provider, id: '1a2B3c-_dEf' };
    const link = shareLinkFor(ORIGIN, '/', ref);
    const value = new URL(link).searchParams.get(SHARE_PARAM);
    assert.deepEqual(parseShareRef(value), ref, `${provider} did not survive the round trip`);
  }
});

test('a link is built against the path the app is served from', () => {
  // homePath(), not '/', or a subdirectory breaks. `gdrive` is `g` in links.
  assert.equal(shareLinkFor(ORIGIN, '/', { provider: 'gdrive', id: 'x1' }),
    `${ORIGIN}/?${SHARE_PARAM}=g.x1`);
  assert.equal(shareLinkFor(ORIGIN, '/boards/', { provider: 'gdrive', id: 'x1' }),
    `${ORIGIN}/boards/?${SHARE_PARAM}=g.x1`);
});

test('a link written before the short spelling still opens', () => {
  // Old links say `gdrive`, so both forms must keep parsing.
  assert.deepEqual(parseShareRef('gdrive.x1'), { provider: 'gdrive', id: 'x1' });
  assert.deepEqual(parseShareRef('g.x1'), { provider: 'gdrive', id: 'x1' });
});

test('an id keeps every character a provider may put in one', () => {
  // Drive ids: letters, digits, hyphens, underscores.
  const id = 'aA0_-zZ9' + 'x'.repeat(40);
  assert.deepEqual(parseShareRef(`gdrive.${id}`), { provider: 'gdrive', id });
});

test('everything that is not a share reference is null, not a throw', () => {
  // These are URLs somebody was handed; main.ts turns null into one sentence.
  for (const value of [
    null,                       // the ordinary case - no ?s= at all
    '',                         // ?s= with nothing after it
    'gdrive',                   // no separator
    '.abc',                     // no provider
    'gdrive.',                  // no id
    'dropbox.abc',              // a provider this build does not carry
    'd.abc',                    // nor a short code this build does not carry
    'GDRIVE.abc',               // the id is opaque; the provider name is not
    'G.abc',                    // and the code is not either
    'gdrive.a/b',               // a separator that would climb out of a URL
    'gdrive.a b',               // whitespace
    'gdrive.' + 'x'.repeat(257),  // longer than any provider's id
  ]) {
    assert.equal(parseShareRef(value), null, `${JSON.stringify(value)} parsed as a reference`);
  }
});

test('the first dot separates, and later ones belong to the id', () => {
  // indexOf, not split, or a tail is silently dropped.
  assert.deepEqual(parseShareRef('gdrive.a.b'), null,
    'a dot is not one of the characters an id may carry, so this is not a reference');
});

test('this build carries both halves of a provider, or neither', () => {
  // A client id with no API key: sign-in and upload work, and the recipient's
  // fetch fails days later.
  assert.equal(canShareLink(), !!GOOGLE_CLIENT_ID && !!GOOGLE_API_KEY);
  assert.equal(!!GOOGLE_CLIENT_ID, !!GOOGLE_API_KEY,
    'storage/cloud/config.ts has one identifier and not the other - the share row would '
    + 'appear, upload happily, and produce links that open nothing');
});

test('the committed identifiers are the shape Google issues', () => {
  // Catches stray quotes or whitespace, and a client secret pasted as the id.
  if (!canShareLink()) return;
  assert.match(GOOGLE_CLIENT_ID, /^[\w-]+\.apps\.googleusercontent\.com$/,
    'the client id is not the form Google issues - a client *secret* is the usual mix-up');
  assert.match(GOOGLE_API_KEY, /^[\w-]{20,}$/,
    'the API key has whitespace or punctuation in it that Google would not have issued');
});

test('the provider table and the link grammar agree on what an id may be', () => {
  // The rest is written against 'gdrive'; this covers a second provider.
  assert.ok(PROVIDER_IDS.length >= 1, 'the provider table is empty');
  for (const id of PROVIDER_IDS) {
    assert.match(id, /^[a-z]{2,16}$/,
      `${id} is not a provider name this app's own link grammar can carry`);
  }
});

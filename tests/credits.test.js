// Every source THIRD-PARTY.md names must be linked from the credits' Made with card, which
// is edited by hand and falls behind. Not the reverse.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { WEB, THIRD_PARTY, read } from './helpers.js';

const html = read(join(WEB, 'index.html'));
const manifest = read(THIRD_PARTY);

/** The Made with card, and nothing else on the page. */
const fold = html.match(/<section id="credits-made"[^>]*>([\s\S]*?)<\/dialog>/)?.[1] ?? '';

test('the credits have a card that lists what ships', () => {
  // Guards the guard: a renamed id would make every assertion below vacuous.
  assert.ok(fold, 'no <section id="credits-made"> in index.html');
  assert.match(html, /aria-controls="credits-made"/, 'no button opens the card');
  assert.match(fold, /class="credits-deps"/, 'the fold lists nothing');
});

test('every source THIRD-PARTY.md names is linked from the sheet', () => {
  // Whole URLs out of the manifest's tables, deduped.
  const sources = [...new Set(
    [...manifest.matchAll(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+/g)].map(m => m[0]),
  )];
  assert.ok(sources.length >= 4, `only ${sources.length} sources found - has the table moved?`);

  const missing = sources.filter(url => !fold.includes(url));
  assert.deepEqual(missing, [], `named in THIRD-PARTY.md but not in the credits sheet:\n  ${missing.join('\n  ')}`);
});

test('the privacy page lists every source and licence THIRD-PARTY.md names', () => {
  const page = read(join(WEB, 'privacy.html')).split('Open source licences</h2>')[1] ?? '';
  const named = [...manifest.matchAll(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+|web\/assets\/[\w./-]+-(?:OFL|LICENSE)\.txt|web\/assets\/vendor\/\w+\/LICENSE\.txt/g)].map(m => m[0]);
  const missing = [...new Set(named)].filter(what => !page.includes(what));
  assert.deepEqual(missing, [], `named in THIRD-PARTY.md but not on /privacy:\n  ${missing.join('\n  ')}`);
  for (const [fold, count] of page.matchAll(/class="pn-count">(\d+)<[\s\S]*?<\/details>/g)) {
    assert.equal(fold.split('<li>').length - 1, Number(count), 'a fold counts its rows wrong');
  }
});

test('every link in the fold opens safely', () => {
  // Same rule the two credit links above it follow. A target="_blank" without
  // rel="noopener" hands the opened page a handle on this one.
  const links = [...fold.matchAll(/<a\s[^>]*>/g)].map(m => m[0]);
  assert.ok(links.length >= 4, `only ${links.length} links in the fold`);
  for (const tag of links) {
    assert.match(tag, /href="https:\/\//, `not an absolute https link: ${tag}`);
    assert.match(tag, /target="_blank"/, `no target: ${tag}`);
    assert.match(tag, /rel="noopener noreferrer"/, `no rel=noopener: ${tag}`);
  }
});

test('the fold does not claim a licence the manifest disagrees with', () => {
  // The chip beside each name is a two-word fact, and those words have to be
  // the manifest's. "borrowed data" is deliberately not a licence - see
  // file-analyser, which carries no third-party notice because it isn't one.
  const chips = [...fold.matchAll(/class="credits-lic">([^<]+)</g)].map(m => m[1].trim());
  assert.ok(chips.length >= 3, `only ${chips.length} licence chips`);
  for (const chip of chips) {
    if (chip === 'borrowed data') continue;
    assert.ok(
      manifest.includes(chip) || manifest.includes(chip.replace('OFL 1.1', 'Open Font License 1.1')),
      `the sheet says "${chip}" and THIRD-PARTY.md never does`,
    );
  }
});

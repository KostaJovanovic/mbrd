// What the website tells AI agents: the files under web/.well-known/, the headers
// that point at them, and the tools it gives an AI built into the browser (WebMCP).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { WEB } from './helpers.js';
import { webMcpLink, WEB_TOOLS } from '../web/assets/js/platform/webmcp.ts';

const SITE = 'https://mbrd.valjdakosta.com/';
// As the host has them: git checks these out with LF there.
const read = path => readFileSync(join(WEB, path), 'utf8').replaceAll('\r\n', '\n');
const local = url => { assert.ok(url.startsWith(SITE), url); return url.slice(SITE.length); };

test('the skill index has the digest of the skill as it is', () => {
  const { skills } = JSON.parse(read('.well-known/agent-skills/index.json'));
  assert.ok(skills.length);
  for (const s of skills) {
    assert.equal(s.digest, `sha256:${createHash('sha256').update(read(local(s.url))).digest('hex')}`, `${s.name}: put the new digest in index.json`);
  }
});

test('the catalog and every header for agents name files that are there', () => {
  for (const e of JSON.parse(read('.well-known/ai-catalog.json')).entries) assert.ok(existsSync(join(WEB, local(e.url))), e.url);
  const headers = read('_headers');
  const link = /^\/\n {2}Link: (.*)$/m.exec(headers)?.[1] ?? '';
  const named = [...link.matchAll(/<\/([^>]*)>/g), ...headers.matchAll(/^\/(\.well-known\/[^*\n]+)$/gm)].map(m => m[1]);
  assert.ok(named.length >= 3, `only ${named.length} found`);
  for (const path of named) assert.ok(existsSync(join(WEB, path)), path);
});

/** A browser with WebMCP, for as long as `use` runs. */
async function browser({ toolManager, modelContext }, use) {
  globalThis.window = { toolManager };
  globalThis.document = { modelContext };
  try { await use(webMcpLink()); } finally { delete globalThis.window; delete globalThis.document; }
}

test('no tool in the browser names a file on the computer', () => {
  assert.ok(WEB_TOOLS.length > 20);
  for (const t of WEB_TOOLS) assert.doesNotMatch(JSON.stringify(t), /\bpath\b|cover_path/i, t.name);
});

test('both shapes of WebMCP get every tool, and a browser with neither gets none', async () => {
  await browser({}, link => assert.equal(link, null));
  const flat = [], nested = [];
  await browser({ modelContext: { registerTool: async t => { flat.push(t); } } }, link => link.onCall(async () => ({ content: [] })));
  await browser({ toolManager: { registerTool: async t => { nested.push(t); } }, modelContext: { registerTool: () => assert.fail('registered twice') } },
    link => link.onCall(async () => ({ content: [] })));
  assert.equal(flat.length, WEB_TOOLS.length);
  assert.equal(nested.length, WEB_TOOLS.length);
  assert.equal(flat.find(t => t.name === 'empty_bin').annotations.consequentialHint, true);
  assert.equal(nested.find(t => t.name === 'read_board').naturalLanguageProperties.annotations.effectHint, 'none');
});

test('a call from the browser is held to the schema, answered, refused and stopped', async () => {
  const tools = new Map(), calls = [], stopped = [];
  let reply = { content: [{ type: 'text', text: '{"ok":1}' }] };
  await browser({ modelContext: { registerTool: async t => { tools.set(t.name, t); } } }, async link => {
    link.onCall(async call => { calls.push(call); return reply; });
    link.onCancel(id => stopped.push(id));
    const run = (name, args, more) => tools.get(name).execute(args, more);

    assert.equal(await run('read_board', undefined), '{"ok":1}');
    await assert.rejects(run('add_cards', { cards: [{ path: 'C:\\a.png' }] }), /path is not something this tool takes/);
    await assert.rejects(run('open_board', {}), /id is missing/);
    assert.equal(calls.length, 1, 'a bad call reached the board');

    reply = { isError: true, content: [{ type: 'text', text: 'The person said no' }] };
    await assert.rejects(run('empty_bin', {}), /said no/);
    reply = { content: [{ type: 'image', data: 'AAAA', mimeType: 'image/png' }] };
    assert.doesNotMatch(await run('read_card', { id: 'a' }), /AAAA/);

    const control = new AbortController();
    await run('list_boards', {}, { signal: control.signal });
    control.abort();
    assert.deepEqual(stopped, [calls.at(-1).id]);
  });
});

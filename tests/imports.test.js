// Every module must load without a browser: no browser globals at import time
// (inside a function is fine).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';

import { JS, walk } from './helpers.js';

/** Workers that are not modules: skipped by the import loop, parsed below. */
const CLASSIC_WORKERS = [
  'optimize/media-worker.js', 'import/tiff-worker.js', 'mesh/occt-worker.js',
  // importScripts a vendored build, and shims `self.window` and `self.document`
  // because heic2any was written for a page.
  'import/heif-worker.js',
];

/** ES module workers, also not units. */
const MODULE_WORKERS = ['canvas/matte-worker.js'];

/** The seven exceptions: main.ts, ui/appearance.ts and the five workers. */
const DOM_ENTRY_POINTS = new Set([
  'main.ts', 'ui/appearance.ts', ...CLASSIC_WORKERS, ...MODULE_WORKERS,
]);

const modules = walk(JS, ['.js', '.ts'], JS)
  .filter(m => m !== 'import/formats.ts');       // generated

test('every module is listed as testable or as a DOM entry point', () => {
  assert.ok(modules.length > 20, `only found ${modules.length} modules - is the walk right?`);
  for (const m of DOM_ENTRY_POINTS) {
    assert.ok(modules.includes(m), `${m} is listed as an entry point but does not exist`);
  }
  // The list's size is part of the rule.
  assert.equal(DOM_ENTRY_POINTS.size, 7,
    'there are seven documented DOM entry points; an eighth needs the argument '
    + 'for it written into the comment above, not just the name added');
});

/**
 * Browser globals Node also defines, so an import-time read does not throw.
 * Recorded, not thrown: a throwing getter leaves the module half-evaluated.
 */
const NODE_PROVIDES = ['navigator', 'crypto', 'performance', 'Blob', 'File'];

function watchGlobals(touched) {
  const saved = [];
  for (const name of NODE_PROVIDES) {
    const desc = Object.getOwnPropertyDescriptor(globalThis, name);
    if (!desc || !desc.configurable) continue;
    saved.push([name, desc]);
    Object.defineProperty(globalThis, name, {
      configurable: true,
      enumerable: desc.enumerable,
      get() {
        touched.add(name);
        return desc.get ? desc.get.call(globalThis) : desc.value;
      },
    });
  }
  return () => { for (const [name, desc] of saved) Object.defineProperty(globalThis, name, desc); };
}

for (const mod of modules) {
  if (DOM_ENTRY_POINTS.has(mod)) continue;
  test(`${mod} imports without a browser`, async () => {
    const touched = new Set();
    const restore = watchGlobals(touched);
    try {
      await import(pathToFileURL(join(JS, mod)).href);
    } finally {
      restore();
    }
    assert.deepEqual([...touched], [],
      `${mod} reads ${[...touched].join(', ')} while its body runs. Node defines `
      + 'these, so the import succeeds and the module is still browser-only at '
      + 'load. Move the read into a function or an init*().');
  });
}

test('the workers parse, though nothing can import them', async () => {
  // Otherwise only CI's parse leg checks them, after the deploy has started.
  const { Script } = await import('node:vm');
  const { readFileSync } = await import('node:fs');
  for (const rel of CLASSIC_WORKERS) {
    const src = readFileSync(join(JS, ...rel.split('/')), 'utf8');
    assert.doesNotThrow(() => new Script(src, { filename: rel }), rel);
  }
});

test('the module workers parse, though the import loop skips them', async () => {
  // `node --check`, since importing one would load its wasm runtime.
  // package.json's "type": "module" makes it a module parse.
  const { spawnSync } = await import('node:child_process');
  assert.ok(MODULE_WORKERS.length > 0, 'no module workers listed');
  for (const rel of MODULE_WORKERS) {
    const run = spawnSync(process.execPath, ['--check', join(JS, ...rel.split('/'))], { encoding: 'utf8' });
    assert.equal(run.status, 0, `${rel} does not parse:\n${run.stderr}`);
  }
});

// Module layering: no cycles, and util/geometry <- state <- {import, storage,
// canvas} <- ui, canvas reaching import only for the generated catalogue
// (architecture.md). DEBT is empty and may only shrink. optimize/ is unranked.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { JS, walk } from './helpers.js';

// --- The graph ---

const modules = walk(JS, ['.js', '.ts'], JS);

/** Resolve one './x' or '../y' specifier against the module that wrote it. */
function resolveSpec(mod, spec) {
  const dir = mod.includes('/') ? mod.slice(0, mod.lastIndexOf('/')) : '';
  const parts = (dir ? dir.split('/') : []);
  for (const seg of spec.split('/')) {
    if (seg === '.' || seg === '') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  let target = parts.join('/');
  // Specifiers carry their real extension. This fallback keeps a stray one in
  // the graph.
  if (!/\.(js|mjs|ts)$/.test(target)) target += '.js';
  return target;
}

/** False for vendored libraries, which have no layer (vendor.test.js checks them). */
const ours = target => !target.startsWith('vendor/') && !target.startsWith('../');

/** Static import specifiers in one module, resolved to module-relative paths. */
function importsOf(mod) {
  const src = readFileSync(join(JS, mod), 'utf8');
  const out = [];
  // Static forms only.
  const withFrom = /(?:^|\n)\s*(?:import|export)\b[^;]*?\bfrom\s*['"](\.[^'"]+)['"]/g;
  const bare = /(?:^|\n)\s*import\s*['"](\.[^'"]+)['"]/g;
  for (const re of [withFrom, bare]) {
    let m;
    while ((m = re.exec(src))) out.push(resolveSpec(mod, m[1]));
  }
  return out;
}

/**
 * Dynamic imports: may break a cycle, so not in that check, but still held to
 * direction.
 */
function dynamicImportsOf(mod) {
  const src = readFileSync(join(JS, mod), 'utf8');
  const out = [];
  const re = /\bimport\s*\(\s*['"](\.[^'"]+)['"]/g;
  let m;
  while ((m = re.exec(src))) out.push(resolveSpec(mod, m[1]));
  return out;
}

const edges = [];
const dynamicEdges = [];
for (const mod of modules) {
  for (const target of importsOf(mod).filter(ours)) edges.push([mod, target]);
  for (const target of dynamicImportsOf(mod).filter(ours)) dynamicEdges.push([mod, target]);
}

test('every import resolves to a module that exists', () => {
  // Also catches dangling dynamic specifiers, which otherwise only CI's build
  // finds, after the push.
  const present = new Set(modules);
  const dangling = [...edges, ...dynamicEdges].filter(([, to]) => !present.has(to));
  assert.deepEqual(dangling.map(e => e.join(' -> ')), [], 'import target not found on disk');
});

// --- Cycles ---

test('the import graph has no cycle', () => {
  const adj = new Map(modules.map(m => [m, []]));
  for (const [from, to] of edges) if (adj.has(to)) adj.get(from).push(to);

  const WHITE = 0, GREY = 1, BLACK = 2;
  const colour = new Map(modules.map(m => [m, WHITE]));
  const stack = [];

  function visit(node) {
    colour.set(node, GREY);
    stack.push(node);
    for (const next of adj.get(node)) {
      if (colour.get(next) === GREY) {
        const from = stack.indexOf(next);
        return [...stack.slice(from), next].join(' -> ');
      }
      if (colour.get(next) === WHITE) {
        const cycle = visit(next);
        if (cycle) return cycle;
      }
    }
    stack.pop();
    colour.set(node, BLACK);
    return null;
  }

  for (const m of modules) {
    if (colour.get(m) === WHITE) {
      const cycle = visit(m);
      assert.equal(cycle, null, `import cycle: ${cycle}`);
    }
  }
});

// --- Direction ---

const BASE = new Set([
  'util.ts', 'geometry.ts', 'measure.ts', 'layout-settings.ts', 'version.js',
  // Read by main.ts, ui/panel.ts and commands/view.ts.
  'page.ts',
  // Quality flags and wheel meaning: canvas/* reads, ui/ writes.
  'quality.ts',
  'controls.ts',
  // Pure arithmetic over points and columns; state.ts reads the catalogue, and
  // ui/feed.ts packs by columns.
  'arrange/arrangements.ts',
  'arrange/columns.ts',
  'arrange/nudge.ts',
  'merge.ts',
  'combine.ts',
  'stickers/catalogue.ts',
  // The floor under state.ts; none may import it back.
  'board-store.ts', 'board-model.ts', 'history.ts', 'sticky.ts', 'layout.ts', 'stacking.ts',
  'tour-model.ts',
  // Below history.ts, which calls in here. Knows nothing of the file format.
  'timeline.ts',
  // Reading a .mbrd is a pure transform; only the swap-in is a mutation.
  'board-schema.ts',
  'board-tree.ts',
  'comment-model.ts',
  // No commit and no history, so not state.ts's.
  'onboarding.ts',
  // The TV's clock and its card, added with no commit.
  'tv.ts',
  'clipboard.ts',
  'connections.ts',
  'trash.ts',
  // Reads board.layouts directly to avoid a cycle with layout.ts.
  'fences.ts',
  // Pure: obstacles are handed in.
  'web-graph.ts',
  'web-route.ts',
  // Imported from every tier, importing nothing. notify.ts's rendering is
  // injected (setOverlays()).
  'crypto.ts', 'prefs.ts', 'notify.ts', 'media/transport.ts',
  // The board's own look is injected (setOwnLook()).
  'picture-root.ts',
  'image-header.ts',
  'bytes.ts',
  'color.ts',
  // Installed before any layer above it; board probe injected (setBoardProbe()).
  'errors.ts',
  // Asks through setRiskPrompt().
  'consent.ts',
  // Under storage/, import/, canvas/ and main.ts, which all ask.
  'platform/platform.ts', 'platform/electron.ts', 'platform/webmcp.ts',
  // Imports nothing: the desktop's own programs read it too.
  'platform/mcp-tools.ts',
]);

/**
 * True when an edge points the wrong way. Only rules stated in CLAUDE.md and
 * research/docs/architecture.md; the cycle check covers the rest.
 */
function inverted(from, to) {
  if (to === 'main.ts') return true;                       // nothing wires the wiring point
  if (BASE.has(from) && !BASE.has(to)) return true;        // the base layer depends on nothing above it
  if (from === 'state.ts' && !BASE.has(to)) return true;   // state is below the services and the ui
  if (from.startsWith('storage/') && to.startsWith('ui/')) return true;   // storage must not open the interface
  if (from.startsWith('canvas/') && to.startsWith('import/') && to !== 'import/formats.ts') return true; // canvas -> import: catalog only
  // Except note-model.ts: pure strings, needed by storage/mbrd.ts for note
  // sidecars.
  if (from.startsWith('storage/') && to.startsWith('canvas/') && to !== 'canvas/note-model.ts') return true;
  // Services never reach up into ui/.
  if (from.startsWith('canvas/') && to.startsWith('ui/')) return true;
  if (from.startsWith('import/') && to.startsWith('ui/')) return true;
  return false;
}

/** Known inversions, each with the fix that would clear it. */
const DEBT = new Map([]);

test('the only layering inversions are the ones on record', () => {
  const found = edges
    .filter(([from, to]) => inverted(from, to))
    .map(([from, to]) => `${from} -> ${to}`)
    .sort();
  const recorded = [...DEBT.keys()].sort();
  assert.deepEqual(found, recorded);
});

test('no line of debt has already been paid off', () => {
  // A paid-off entry guards nothing.
  const present = new Set(edges.map(([from, to]) => `${from} -> ${to}`));
  const stale = [...DEBT.keys()].filter(e => !present.has(e));
  assert.deepEqual(stale, [], 'listed as debt but the import is already gone');
});

/** The same for `await import()` edges. */
const DYNAMIC_DEBT = new Map([]);

test('no layering inversion hides behind a dynamic import', () => {
  const found = dynamicEdges
    .filter(([from, to]) => inverted(from, to))
    .map(([from, to]) => `${from} -> ${to}`)
    .sort();
  assert.deepEqual(found, [...DYNAMIC_DEBT.keys()].sort());
});

test('no line of dynamic debt has already been paid off', () => {
  const present = new Set(dynamicEdges.map(([from, to]) => `${from} -> ${to}`));
  const stale = [...DYNAMIC_DEBT.keys()].filter(e => !present.has(e));
  assert.deepEqual(stale, [], 'listed as debt but the dynamic import is already gone');
});

test('the dynamic walk found the seams it is supposed to be watching', () => {
  // A regex matching nothing would pass both tests above. 8 is a floor.
  assert.ok(dynamicEdges.length >= 8,
    `the dynamic import walk found ${dynamicEdges.length} edges - the tree has at least eight`);
});

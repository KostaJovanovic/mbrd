// tokens.css's palette blocks, read for gen-tier-palettes.mjs and
// preset-oklch.mjs. Read before the whimsy tiers: those blocks are not palettes.

import { readFileSync } from 'node:fs';
import { oklch } from '../web/assets/js/ui/pigments.ts';

export const css = readFileSync(new URL('../web/assets/css/tokens.css', import.meta.url), 'utf8');

/** [name, declarations] per palette. Papyrus is the bare :root, named null. */
export const looks = [[null, css.slice(css.indexOf(':root {'), css.indexOf('/* ====', css.indexOf(':root {')))]];
for (const m of css.matchAll(/:root\[data-palette="([a-z0-9-]+)"\]\s*\{([^}]*)\}/g)) looks.push([m[1], m[2]]);

/** A block's literal #rrggbb `token` in OKLCh. Null for a mix or a missing one. */
export function literal(body, token) {
  const m = body.match(new RegExp(`${token}:\\s*(#[0-9a-f]{6})\\b`, 'i'));
  if (!m) return null;
  return oklch(...[1, 3, 5].map(i => parseInt(m[1].slice(i, i + 2), 16)));
}

// Print the OKLCh range and mean of every preset pigment in tokens.css.
// The SHEET and PIGMENT tables in pigments.ts come from this output.

import { literal, looks } from './palettes.mjs';

const TOKENS = [
  '--paper', '--paper-2', '--paper-3', '--paper-card',
  '--ink', '--ink-2', '--ink-3', '--rule', '--rule-2',
  '--accent', '--accent-warm', '--accent-deep', '--leafy',
];

const seen = new Map(TOKENS.map(t => [t, []]));
const hueOf = new Map();

for (const [name, body] of looks) {
  const hues = {};
  for (const token of TOKENS) {
    const c = literal(body, token);
    if (!c) continue;
    seen.get(token).push(c);
    hues[token] = c.h;
  }
  hueOf.set(name ?? 'papyrus', hues);
}

const f = (n, d = 3) => n.toFixed(d).padStart(d + 3);
console.log('token'.padEnd(14), 'L min  mean   max  |  C min  mean   max  | n');
for (const token of TOKENS) {
  const xs = seen.get(token);
  if (!xs.length) continue;
  const L = xs.map(x => x.L), C = xs.map(x => x.C);
  const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
  console.log(
    token.padEnd(14),
    f(Math.min(...L)), f(mean(L)), f(Math.max(...L)), ' | ',
    f(Math.min(...C)), f(mean(C)), f(Math.max(...C)), ' |', xs.length,
  );
}

// Hue offset from --accent per palette — what the dh offsets in PIGMENT encode.
const turn = (a, b) => { const d = (b - a + 540) % 360 - 180; return d; };
console.log('\nhue offset from --accent, per palette');
for (const [name, hues] of hueOf) {
  const base = hues['--accent'];
  console.log(
    name.padEnd(10),
    ['--accent-warm', '--accent-deep', '--leafy', '--paper', '--ink']
      .map(t => `${t.replace('--', '')} ${turn(base, hues[t]).toFixed(0).padStart(4)}`)
      .join('  '),
  );
}

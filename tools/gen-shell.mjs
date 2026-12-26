// Write what index.html decides into the three files that repeat it:
// web/404.html, a byte copy of the page; web/collage.html, its Collage letters
// pop-up as a page of its own; and the stylesheet block of SHELL in web/sw.js,
// every sheet index.html links in its order. save.bat runs this on every save;
// tests/css-order.test.js, tests/notfound.test.js and tests/collage.test.js fail
// when a commit went round it. Pure Node, no dependencies.
//
//   node tools/gen-shell.mjs

import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..', 'web');

const BEGIN = '// Stylesheets: begin. Written by tools/gen-shell.mjs from the links in';
const END = '// Stylesheets: end.';

/** Every stylesheet the page links, in document order, comments dropped. */
export const linkedSheets = (html) => [...html
  .replace(/<!--[\s\S]*?-->/g, '')
  .matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*>/g)]
  .map(([tag]) => (/\bhref="assets\/css\/([^"]+\.css)"/.exec(tag) ?? [])[1])
  .filter(Boolean);

/** sw.js with the lines between the two markers replaced by `sheets`. */
export function shellWithSheets(sw, sheets) {
  const eol = sw.includes('\r\n') ? '\r\n' : '\n';
  const start = sw.indexOf(BEGIN);
  const stop = sw.indexOf(END, start);
  if (start < 0 || stop < 0) throw new Error('sw.js has lost the stylesheet markers in SHELL');
  const indent = sw.slice(sw.lastIndexOf('\n', start) + 1, start);
  const lines = [
    `${BEGIN}${eol}${indent}// index.html, in cascade order, so edit those and not these.`,
    ...sheets.map(name => `${indent}'./assets/css/${name}',`),
    `${indent}`,
  ];
  return sw.slice(0, start) + lines.join(eol) + sw.slice(stop);
}

/**
 * web/collage.html: index.html's stylesheets and pre-paint look, then the pop-up,
 * open, with the few parts of the page it leans on. It has nothing to close and no
 * board, so the close button goes and the last button copies instead. noindex and
 * out of sitemap.xml while it is not announced anywhere.
 */
export function collagePage(html) {
  const part = (what) => {
    const found = what.exec(html);
    if (!found) throw new Error(`index.html has nothing like ${what} for web/collage.html`);
    return found[0];
  };
  const swap = (text, from, to) => {
    if (!from.test(text)) throw new Error(`the #collage block has nothing like ${from}`);
    return text.replace(from, to);
  };
  let box = part(/<dialog id="collage"[\s\S]*?<\/dialog>/);
  box = swap(box, /<dialog /, '<dialog open ');
  box = swap(box, /\s*<button[^>]*id="collage-close"[\s\S]*?<\/button>/, '');
  box = swap(box, />Put on board</, '>Copy picture<');
  const title = 'Collage letters - mbrd', about = 'Make a word out of flowers, leaves and stones on cut paper.';
  const site = 'https://mbrd.valjdakosta.com';
  return `<!doctype html>
<!-- GENERATED - do not edit. Run: node tools/gen-shell.mjs
     The Collage letters pop-up of index.html as a page of its own, to be shared.
     ui/collage-page.ts runs it. No <base>, like patch.html: it has one address. -->
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title}</title>
<meta name="description" content="${about}">
<meta name="robots" content="noindex">
<meta name="color-scheme" content="light">
<meta name="theme-color" content="#f7f7f7">
<link rel="icon" href="assets/img/favicon.ico">
<link rel="apple-touch-icon" href="assets/img/icon-192.png">
<meta property="og:type" content="website">
<meta property="og:site_name" content="mbrd">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${about}">
<meta property="og:url" content="${site}/collage">
${part(/<meta property="og:image" [\s\S]*?<meta property="og:image:alt"[^>]*>/)}
<meta name="twitter:card" content="summary_large_image">

${part(/<link rel="preload"[\s\S]*?(?=<\/head>)/).trim()}
</head>
<body class="collage-page">

${box}

${part(/<dialog id="cutouts"[\s\S]*?<\/dialog>/)}

${part(/<dialog id="cut-editor"[\s\S]*?<\/dialog>/)}

${part(/<div id="busy"[\s\S]*?<div id="toast"[^>]*><\/div>/)}

${part(/<dialog id="ask"[\s\S]*?<\/dialog>/)}

<script type="module">
import { initCollagePage } from './assets/collage.js';
initCollagePage();
</script>
</body>
</html>
`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const index = join(WEB, 'index.html');
  // Bytes, not text: tests/notfound.test.js fails on one differing byte.
  copyFileSync(index, join(WEB, '404.html'));
  const swPath = join(WEB, 'sw.js');
  const sw = readFileSync(swPath, 'utf8');
  const next = shellWithSheets(sw, linkedSheets(readFileSync(index, 'utf8')));
  if (next !== sw) writeFileSync(swPath, next);
  writeFileSync(join(WEB, 'collage.html'), collagePage(readFileSync(index, 'utf8')));
}

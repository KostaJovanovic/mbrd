// Build web/patch.html from patch-notes.md.
//
//   node tools/gen-patch-page.mjs [output-path]
//
// Takes index.html's <head> and appends the changelog: a document, no bundle.
// The pre-paint script is copied byte for byte (same CSP hash). patch.css and
// the markup are shared with the hand-written web/privacy.html, which gets its
// flowers from here, between two markers. main.ts's isPatch branch is not dead:
// sw.js precaches this page.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PIECE_SHEETS } from '../web/assets/js/ui/collage-pieces.ts';
import { seeded } from '../web/assets/js/ui/collage-pack.ts';
import { shuffle } from '../web/assets/js/util.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = join(ROOT, 'patch-notes.md');
const SHELL = join(ROOT, 'web', 'index.html');
// Optional path argument writes elsewhere (for inspection without overwriting).
const OUT = process.argv[2] ? resolve(process.argv[2]) : join(ROOT, 'web', 'patch.html');

const SITE = 'https://mbrd.app';

// ---------------------------------------------------------------------------
// The source
// ---------------------------------------------------------------------------

/** Split on "## Releases" — prose above it is the writing guide, not content. */
function parseSource(text) {
  const cut = text.indexOf('\n## Releases\n');
  if (cut < 0) throw new Error('patch-notes.md has no "## Releases" heading');
  const body = text.slice(cut + '\n## Releases\n'.length);

  const releases = [];
  let current = null;
  for (const raw of body.split('\n')) {
    const line = raw.trimEnd();
    let m;
    if ((m = line.match(/^## (.+)$/))) {
      current = { name: m[1].trim(), commits: '', date: '', lead: '', fold: Infinity, parts: [{ head: null, bullets: [] }] };
      releases.push(current);
      continue;
    }
    if (!current) {
      if (line.trim()) throw new Error(`stray line before the first release: ${line}`);
      continue;
    }
    if ((m = line.match(/^commits:\s*(.+)$/))) { current.commits = m[1].trim(); continue; }
    if ((m = line.match(/^date:\s*(.+)$/))) { current.date = m[1].trim(); continue; }
    if ((m = line.match(/^letters:\s*(.+)$/))) { current.letters = m[1].trim(); continue; }
    // Every part from here on goes in the drop-down.
    if (line === 'more:') {
      if (current.fold < Infinity) throw new Error(`"${current.name}" has two more: lines`);
      current.fold = current.parts.push({ head: null, bullets: [] }) - 1;
      continue;
    }
    if ((m = line.match(/^### (.+)$/))) {
      current.parts.push({ head: m[1].trim(), bullets: [] });
      continue;
    }
    if ((m = line.match(/^- (.+)$/))) {
      let body = m[1].trim();
      let tag = null;
      const t = body.match(/^\[(new|fix|faster)\]\s*/);
      if (t) { tag = t[1]; body = body.slice(t[0].length); }
      current.parts.at(-1).bullets.push({ tag, body });
      continue;
    }
    // An indented picture goes beside the bullet above it.
    if ((m = line.match(/^\s+!\[(.+)\]\(([\w.-]+)\)$/))) {
      const bullet = current.parts.at(-1).bullets.at(-1);
      if (!bullet) throw new Error(`picture before any bullet in "${current.name}": ${line}`);
      if (!existsSync(join(ROOT, 'web', 'assets', 'img', m[2]))) throw new Error(`no such picture in web/assets/img: ${m[2]}`);
      bullet.picture = { said: m[1], file: m[2] };
      continue;
    }
    // An indented line continues the bullet above it, joined with one space.
    if ((m = line.match(/^\s+(\S.*)$/))) {
      const bullets = current.parts.at(-1).bullets;
      if (!bullets.length) throw new Error(`continuation before any bullet in "${current.name}": ${line}`);
      bullets.at(-1).body += ' ' + m[1].trim();
      continue;
    }
    // Plain lines before the first bullet are the lead paragraph.
    if (line && current.parts.length === 1 && !current.parts[0].bullets.length) {
      current.lead += (current.lead && ' ') + line;
      continue;
    }
    if (line.trim()) throw new Error(`unreadable line in "${current.name}": ${line}`);
  }

  for (const r of releases) {
    if (!r.commits) throw new Error(`"${r.name}" has no commits:`);
    if (!r.date) throw new Error(`"${r.name}" has no date:`);
    if (!r.parts.some(p => p.bullets.length)) throw new Error(`"${r.name}" has no bullets`);
    if (r.fold < Infinity && !r.parts.slice(r.fold).some(p => p.bullets.length)) throw new Error(`"${r.name}" has nothing under more:`);
  }
  if (!releases.length) throw new Error('no releases found');
  return releases;
}

/** The tag word as it is printed. */
const TAG_WORD = { new: 'New', fix: 'Fix', faster: 'Faster' };

const slug = name => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
/** Stable anchor from codename (not a counter — stays valid as releases are added). */
const idOf = name => 'r-' + slug(name);
const partIdOf = (r, part) => `${idOf(r.name)}-${slug(part.head)}`;
/** "8 November 2026" is in "November 2026". */
const monthOf = r => r.date.split(' ').slice(-2).join(' ');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : word.endsWith('x') ? 'es' : 's'}`;

// ---------------------------------------------------------------------------
// Markup
// ---------------------------------------------------------------------------

const esc = s => s
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/’/g, '&rsquo;').replace(/“/g, '&ldquo;')
  .replace(/”/g, '&rdquo;').replace(/…/g, '&hellip;')
  .replace(/·/g, '&middot;').replace(/‑/g, '&#8209;');

/**
 * The app's name in the app's face (`.wm`). Runs after escaping, so the span
 * cannot come from patch-notes.md. Skips <code> spans and a name after `.` or a
 * word character (".mbrd").
 */
const wordmark = html => html
  .split(/(<code>[\s\S]*?<\/code>)/)
  .map(part => part.startsWith('<code>') ? part : part.replace(
    /(^|[^.\w])(mbrd\.?(?![\w.]))/g,
    (_, before, name) => `${before}<span class="wm">${name}</span>`,
  ))
  .join('');

/** The source's inline flavour as markup, escaped first so no source can inject. */
const inline = s => wordmark(esc(s)
  .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/_([^_]+)_/g, '<em>$1</em>'));

/** A release's name; on a crowned one, its number and name as pictures in Collage letters (`letters:`). */
const titleOf = r => (r.letters
  ? `<h2 class="pn-name pn-letters">${[[r.letters, r.letters], [r.name, slug(r.name)]]
    .map(([said, file]) => `<img src="assets/img/patch-${file}.webp" alt="${esc(said)}">`).join(' ')}</h2>`
  : `<h2 class="pn-name">${esc(r.name)}</h2>`);

const CHEVRON = '<svg aria-hidden="true"><use href="assets/icons.svg#i-chevron-right"/></svg>';

const buildNotes = (bullets, tagged = true) => ['  <ul class="pn-notes">', ...bullets.map(b => {
  const tag = tagged && b.tag ? `<span class="pn-tag">${TAG_WORD[b.tag]}</span> ` : '';
  const picture = b.picture ? `<img src="assets/img/${b.picture.file}" alt="${esc(b.picture.said)}" loading="lazy">` : '';
  // The note in a box of its own: a bare one would be cut up at every mark by the row's flex.
  return `    <li${picture && ' class="pn-pictured"'}>${tag}<span>${inline(b.body)}</span>${picture}</li>`;
}), '  </ul>'].join('\n');

/** A part under a row of its own, its fixes last and, past two, behind one more row. */
function buildPart(r, part) {
  const fixes = part.bullets.filter(b => b.tag === 'fix'), rest = part.bullets.filter(b => b.tag !== 'fix');
  const apart = fixes.length > 2 && rest.length > 0;
  const out = [`  <details class="pn-fold" id="${partIdOf(r, part)}">`];
  out.push(`  <summary class="pn-row"><h3>${esc(part.head)}</h3><span class="pn-count">${part.bullets.length}</span>${CHEVRON}</summary>`);
  out.push(buildNotes(apart ? rest : [...rest, ...fixes]));
  if (apart) out.push(`  <details class="pn-more"><summary class="pn-row">${plural(fixes.length, 'fix')}${CHEVRON}</summary>`, buildNotes(fixes, false), '  </details>');
  out.push('  </details>');
  return out.join('\n');
}

/** One release, as the article it is on the page. `split` folds each part by itself, and otherwise
 *  all that is under more: is one drop-down. */
function buildRelease(r, split) {
  const out = [];
  out.push(`<li class="pn-sec" id="${idOf(r.name)}">`);
  out.push('  <header class="pn-sec-head">');
  out.push(`    ${titleOf(r)}`);
  out.push(`    <p class="pn-when">${esc(r.date)}</p>`);
  out.push('  </header>');
  if (r.lead) out.push(`  <p>${inline(r.lead)}</p>`);
  const shown = r.parts.slice(0, r.fold).filter(p => p.bullets.length);
  const under = r.parts.slice(r.fold).filter(p => p.bullets.length);
  const flat = parts => parts.map(p => (p.head ? `  <h3 class="pn-part">${esc(p.head)}</h3>\n` : '') + buildNotes(p.bullets));
  out.push(...flat(shown));
  if (split && under.every(p => p.head)) {
    if (under.length) out.push('  <div class="pn-folds">', ...under.map(p => buildPart(r, p)), '  </div>');
  } else if (under.length) {
    const folded = under.reduce((n, p) => n + p.bullets.length, 0);
    out.push(`  <details class="pn-more">\n  <summary class="pn-row">${plural(folded, 'more change')}${CHEVRON}</summary>`, ...flat(under), '  </details>');
  }
  out.push('</li>');
  return out.join('\n');
}

/** The newest releases, down to the last with letters: (1.0), and the older ones by month. */
function arrange(releases) {
  const now = releases.slice(0, releases.findLastIndex(r => r.letters) + 1 || 1);
  const months = [...Map.groupBy(releases.slice(now.length), monthOf)];
  return { now, months };
}

const buildMonth = ([month, releases]) => `<li class="pn-month"><details class="pn-fold" id="m-${slug(month)}">
<summary class="pn-row"><h2>${esc(month)}</h2><span class="pn-count">${plural(releases.length, 'release')}</span>${CHEVRON}</summary>
<ol class="pn-list">
${releases.map(r => buildRelease(r, false)).join('\n')}
</ol>
</details></li>`;

/** Where the page can be jumped to: the versions that stand open, with their parts, and the months. */
function buildJump({ now, months }) {
  const row = (id, name, kind = '') => `      <li${kind}><a class="pn-row" href="#${id}">${esc(name)}</a></li>`;
  return [
    ...now.flatMap(r => [
      row(idOf(r.name), r.letters ? r.letters.replace(/^v/, 'Version ') : r.name),
      ...(r.letters ? r.parts.slice(r.fold).filter(p => p.head).map(p => row(partIdOf(r, p), p.head, ' class="pn-under"')) : []),
    ]),
    ...months.map(([month]) => row(`m-${slug(month)}`, month)),
  ].join('\n');
}

/** Another number scatters them another way. The same one always the same, or every save would change the page. */
const SEED = 7;
/** One row of ground, how many differ before they come round again, and the clear space kept round each flower. */
const GROUND = [2560, 1440], ROWS = 4, GAP = 34;

/** The Collage's flowers and leaves, each whole, strewn over the rows web/assets/patch.js lays down the page. */
function buildFlowers() {
  const rnd = seeded(SEED), laid = [], rows = Array.from({ length: ROWS }, () => []);
  const deep = GROUND[1] * ROWS, throws = 4000 * ROWS;
  let left = [];
  // Big ones first and smaller where those leave room, each thrown until it lands clear of the rest.
  for (let i = 0; i < throws; i++) {
    if (!left.length) left = shuffle([...PIECE_SHEETS.flowers], rnd);
    const long = 230 - 110 * i / throws, x = rnd() * GROUND[0], y = rnd() * deep;
    // The last row meets the first again further down.
    const near = laid.map(p => [Math.hypot(p.x - x, Math.min(Math.abs(p.y - y), deep - Math.abs(p.y - y))), p]);
    if (near.some(([d, p]) => d < (p.long + long) / 2 * 0.9 + GAP)) continue;
    // Not beside one of its own kind.
    const about = new Set(near.filter(([d]) => d < 520).map(([, p]) => p.kind));
    const at = left.findIndex(([kind]) => !about.has(kind.slice(0, -2)));
    const [[name, bx, by, bw, bh]] = left.splice(Math.max(at, 0), 1);
    laid.push({ x, y, long, kind: name.slice(0, -2) });
    const k = long / Math.max(bw, bh), w = Math.round(bw * k), h = Math.round(bh * k);
    rows[Math.floor(y / GROUND[1])].push(`<g transform="translate(${Math.round(x)} ${Math.round(y % GROUND[1])}) rotate(${Math.round(rnd() * 360)})">`
      + `<svg x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" viewBox="${bx} ${by} ${bw} ${bh}">`
      + '<image href="assets/img/collage/flowers.avif"/></svg></g>');
  }
  return `<div class="pn-flowers" aria-hidden="true"><div class="pn-grain"></div><div class="pn-drift"></div><template>\n${rows
    .map(row => `<svg viewBox="0 0 ${GROUND.join(' ')}">\n${row.join('\n')}\n</svg>`).join('\n')}\n</template></div>`;
}

/**
 * The page. index.html's head is lifted as one slice (first font preload to
 * </head>), so stylesheets keep their order and the pre-paint script keeps its
 * bytes and CSP hash. It must keep that script, or the page silently loses the
 * reader's look. patch.css goes after it, so it is last.
 */
function buildPage(shell, releases) {
  const laid = arrange(releases);
  const bodyStart = shell.indexOf('<body>');
  if (bodyStart < 0) throw new Error('index.html has no <body>');

  const head = shell.slice(0, bodyStart);
  const from = head.indexOf('<link rel="preload"');
  const to = head.lastIndexOf('</head>');
  if (from < 0 || to < 0) throw new Error('cannot find the load block in index.html');
  const loads = head.slice(from, to).trim();
  if (!/<script>/.test(loads)) {
    throw new Error('the load block carries no inline script - has the pre-paint restore moved?');
  }
  // A slice missing one sheet would not be noticed.
  if (!loads.includes('assets/css/tokens.css') || !loads.includes('assets/css/base.css')) {
    throw new Error('the load block is missing the app cascade - has the head been reordered?');
  }

  const stamps = readFileSync(join(ROOT, 'web', 'assets', 'js', 'version.js'), 'utf8');
  // version.js's count, so it matches the app sidebar's foot.
  const commits = (stamps.match(/const COMMIT_COUNT = (\d+)/) || [])[1] || '';
  const oldest = releases.at(-1);
  const DESC = 'Every version of mbrd, newest first - what was added, what was fixed and '
    + 'what got faster on the infinite freeform moodboard that runs in your browser.';
  const SHORT = 'Every version of mbrd, newest first - what was added, what was fixed and '
    + 'what got faster.';

  return `<!doctype html>
<html lang="en">
<head>
<!-- GENERATED - do not edit. Run: node tools/gen-patch-page.mjs
     The prose lives in patch-notes.md at the repository root, the only place the
     changelog is written. The load block below is index.html's own, copied at
     build time so this page wears the app's cascade rather than a second
     account of it. See the head of the generator. -->
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<!-- NO <base href="/"> HERE, unlike index.html, and that is a decision.

     The app carries one because it is served at every address it does not
     have. This page is served at exactly one, so it has nothing to fix - and a
     base would break every fragment link on it: a fragment-only href resolves
     against the base rather than the document, so #r-the-viewer would become
     /#r-the-viewer and following it would leave the changelog and load a board.
     It shipped once and did exactly that. -->
<title>Patch notes - mbrd</title>
<meta name="description" content="${DESC}">
<meta name="author" content="valjdakosta">
<meta name="robots" content="index, follow, max-image-preview:large">
<meta name="color-scheme" content="light">
<meta name="theme-color" content="#f7f7f7">
<link rel="canonical" href="${SITE}/patch">
<link rel="icon" href="assets/img/favicon.ico">
<link rel="apple-touch-icon" href="assets/img/icon-192.png">

<meta property="og:type" content="article">
<meta property="og:site_name" content="mbrd">
<meta property="og:title" content="Patch notes - mbrd">
<meta property="og:description" content="${SHORT}">
<meta property="og:url" content="${SITE}/patch">
<meta property="og:locale" content="en_US">
<meta property="og:image" content="${SITE}/assets/img/og.jpg">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="The word mbrd in white over a bed of colourful flowers and leaves.">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="Patch notes - mbrd">
<meta name="twitter:description" content="${SHORT}">
<meta name="twitter:image" content="${SITE}/assets/img/og.jpg">
<meta name="twitter:image:alt" content="The word mbrd in white over a bed of colourful flowers and leaves.">

<!-- The crumb says where this page sits relative to the app; without it a
     crawler reads /patch as a second, unrelated root. -->
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  "itemListElement": [
    { "@type": "ListItem", "position": 1, "name": "mbrd", "item": "${SITE}/" },
    { "@type": "ListItem", "position": 2, "name": "Patch notes", "item": "${SITE}/patch" }
  ]
}
</script>
<!-- Nothing in either block may depend on the releases, and that is a rule
     rather than an oversight. An inline script is admitted by the hash of its
     bytes (script-src in web/_headers, no unsafe-inline), so a block carrying
     the newest version number is a block whose hash rotates every time somebody
     writes a changelog entry - and the failure that buys is not a stack trace,
     it is the deployed page silently refusing its own metadata. It carried
     "version" until v0.195 and did exactly that. The page states every version
     it covers in its own prose; a crawler is not short of them. -->
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "TechArticle",
  "headline": "mbrd patch notes",
  "description": "${SHORT}",
  "url": "${SITE}/patch",
  "mainEntityOfPage": "${SITE}/patch",
  "image": "${SITE}/assets/img/og.jpg",
  "author": { "@type": "Person", "name": "valjdakosta" },
  "about": { "@type": "SoftwareApplication", "name": "mbrd", "url": "${SITE}/" }
}
</script>

${loads}

<link rel="stylesheet" href="assets/css/patch.css">
</head>
<body>

<!-- The whole page. index.html's body is NOT copied here - see the head of
     tools/gen-patch-page.mjs. There is no sidebar, no board furniture and no
     bundle: this is a document, and the only thing it takes from the app is the
     cascade above and the look that cascade is read at. -->
${FLOWERS}
<main class="pn">
 <div class="pn-side">
  <!-- The way back stays in the window for the whole of a page fifteen thousand
       pixels tall: in the panel beside the text, or on a phone along the top.

       An <a> and not a button: this is a document, and the way out of a
       document is a link.

       href="/" and not "patch/..", matching the footer: this page carries no
       <base>, and the root is the root.

       The list of places to jump to stands in the panel. On a phone the button
       opens it (assets/patch.js). -->
  <nav class="pn-bar">
    <a class="pn-row" href="/">
      <svg aria-hidden="true"><use href="assets/icons.svg#i-chevron-left"/></svg>
      Back to the board
    </a>
    <button class="pn-row pn-opener" type="button" aria-expanded="false">Jump to${CHEVRON}</button>
    <div class="pn-jump"><ol>
${buildJump(laid)}
    </ol></div>
  </nav>
  <header class="pn-head">
    <h1 class="pn-title">Patch notes</h1>
    <p class="pn-lede">What has changed in mbrd, newest first.</p>
    <!-- The three numbers this page can state without anybody writing them
         down: how many releases there are, how many commits they cover, and
         when it started. All counted from the source. -->
    <p class="pn-tally">
      <span>${releases.length} releases</span>
      <span>${commits} commits</span>
      <span>since ${esc(oldest.date)}</span>
    </p>
  </header>
  <!-- A link too, to the app at #update, which runs the app's own check once
       the board is up (openingUpdateCheck() in page.ts): the check needs the
       service worker or the shell's updater, and neither is on this page. -->
  <div class="pn-update">
    <a class="pn-row" href="/#update">
      <svg aria-hidden="true"><use href="assets/icons.svg#i-reload"/></svg>
      Check for updates
    </a>
  </div>
 </div>

 <div class="pn-body">
  <ol class="pn-list">
${[...laid.now.map(r => buildRelease(r, true)), ...laid.months.map(buildMonth)].join('\n')}
  </ol>

  <footer class="pn-foot">
    <span><span class="wm">mbrd</span> by valjdakosta</span>
    <a href="/">Back to the board</a>
  </footer>
 </div>
</main>
<script type="module" src="assets/patch.js"></script>
</body>
</html>
`;
}

// ---------------------------------------------------------------------------

const FLOWERS = buildFlowers();
const releases = parseSource(readFileSync(SOURCE, 'utf8'));
const page = buildPage(
  readFileSync(SHELL, 'utf8'),
  releases,
);
writeFileSync(OUT, page);
if (!process.argv[2]) {
  const at = join(ROOT, 'web', 'privacy.html'), old = readFileSync(at, 'utf8');
  const marked = /(<!-- Flowers: begin[^>]*-->\n)[\s\S]*(<!-- Flowers: end -->)/;
  if (!marked.test(old)) throw new Error('web/privacy.html has lost its flower markers');
  writeFileSync(at, old.replace(marked, (_, begin, end) => `${begin}${FLOWERS}\n${end}`));
}
console.log(`${releases.length} releases`);
console.log(`  ${OUT}  ${page.length} bytes`);

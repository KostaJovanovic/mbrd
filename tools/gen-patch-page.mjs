// Build web/patch.html from patch-notes.md.
//
//   node tools/gen-patch-page.mjs [output-path]
//
// Takes index.html's <head> and appends the changelog: a document, no bundle.
// The pre-paint script is copied byte for byte (same CSP hash). patch.css and
// the markup are shared with the hand-written web/privacy.html. main.ts's
// isPatch branch is not dead: sw.js precaches this page.

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = join(ROOT, 'patch-notes.md');
const SHELL = join(ROOT, 'web', 'index.html');
// Optional path argument writes elsewhere (for inspection without overwriting).
const OUT = process.argv[2] ? resolve(process.argv[2]) : join(ROOT, 'web', 'patch.html');

const SITE = 'https://mbrd.valjdakosta.com';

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
      current = { name: m[1].trim(), version: '', date: '', parts: [{ head: null, bullets: [] }] };
      releases.push(current);
      continue;
    }
    if (!current) {
      if (line.trim()) throw new Error(`stray line before the first release: ${line}`);
      continue;
    }
    if ((m = line.match(/^version:\s*(.+)$/))) { current.version = m[1].trim(); continue; }
    if ((m = line.match(/^date:\s*(.+)$/))) { current.date = m[1].trim(); continue; }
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
    // An indented line continues the bullet above it, joined with one space.
    if ((m = line.match(/^\s+(\S.*)$/))) {
      const bullets = current.parts.at(-1).bullets;
      if (!bullets.length) throw new Error(`continuation before any bullet in "${current.name}": ${line}`);
      bullets.at(-1).body += ' ' + m[1].trim();
      continue;
    }
    if (line.trim()) throw new Error(`unreadable line in "${current.name}": ${line}`);
  }

  for (const r of releases) {
    if (!r.version) throw new Error(`"${r.name}" has no version:`);
    if (!r.date) throw new Error(`"${r.name}" has no date:`);
    if (!r.parts.some(p => p.bullets.length)) throw new Error(`"${r.name}" has no bullets`);
  }
  if (!releases.length) throw new Error('no releases found');
  return releases;
}

/** The tag word as it is printed. */
const TAG_WORD = { new: 'New', fix: 'Fix', faster: 'Faster' };

/** Stable anchor from codename (not a counter — stays valid as releases are added). */
const idOf = name => 'r-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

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

/** One release, as the article it is on the page. */
function buildRelease(r) {
  const out = [];
  out.push(`<li class="pn-sec" id="${idOf(r.name)}">`);
  out.push('  <header class="pn-sec-head">');
  out.push(`    <h2 class="pn-name">${esc(r.name)}</h2>`);
  out.push(`    <p class="pn-when"><span>${esc(r.version)}</span> <span>${esc(r.date)}</span></p>`);
  out.push('  </header>');
  for (const part of r.parts) {
    if (!part.bullets.length) continue;
    if (part.head) out.push(`  <h3 class="pn-part">${esc(part.head)}</h3>`);
    out.push('  <ul class="pn-notes">');
    for (const b of part.bullets) {
      const tag = b.tag ? `<span class="pn-tag">${TAG_WORD[b.tag]}</span> ` : '';
      // The note in a box of its own: a bare one would be cut up at every mark by the row's flex.
      out.push(`    <li>${tag}<span>${inline(b.body)}</span></li>`);
    }
    out.push('  </ul>');
  }
  out.push('</li>');
  return out.join('\n');
}

/**
 * The page. index.html's head is lifted as one slice (first font preload to
 * </head>), so stylesheets keep their order and the pre-paint script keeps its
 * bytes and CSP hash. It must keep that script, or the page silently loses the
 * reader's look. patch.css goes after it, so it is last.
 */
function buildPage(shell, releases, entries) {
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
<meta property="og:image" content="${SITE}/assets/img/og.png">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="The word mbrd made of flowers, leaves and stones, on a card in the middle of a board of photos, notes and colour swatches joined by lines.">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="Patch notes - mbrd">
<meta name="twitter:description" content="${SHORT}">
<meta name="twitter:image" content="${SITE}/assets/img/og.png">
<meta name="twitter:image:alt" content="The word mbrd made of flowers, leaves and stones, on a card in the middle of a board of photos, notes and colour swatches joined by lines.">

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
  "image": "${SITE}/assets/img/og.png",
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
<main class="pn">
 <div class="pn-side">
  <!-- The way back stays in the window for the whole of a page fifteen thousand
       pixels tall: in the panel beside the text, or on a phone along the top.

       An <a> and not a button: this is a document, and the way out of a
       document is a link. Nothing on this page runs, so there is nothing else
       it could have been.

       href="/" and not "patch/..", matching the footer: this page carries no
       <base>, and the root is the root.

       Check for updates is a link too, to the app at #update, which runs the
       app's own check once the board is up (openingUpdateCheck() in page.ts):
       the check needs the service worker or the shell's updater, and neither
       is on this page. -->
  <nav class="pn-bar">
    <a class="pn-row" href="/">
      <svg aria-hidden="true"><use href="assets/icons.svg#i-chevron-left"/></svg>
      Back to the board
    </a>
    <a class="pn-row" href="/#update">
      <svg aria-hidden="true"><use href="assets/icons.svg#i-reload"/></svg>
      Check for updates
    </a>
  </nav>
  <header class="pn-head">
    <h1 class="pn-title">Patch notes</h1>
    <p class="pn-lede">What has changed in mbrd, newest first. The things
      worth knowing about, rather than every commit.</p>
    <!-- The three numbers this page can state without anybody writing them
         down: how many releases there are, how many commits they cover, and
         when it started. All counted from the source. -->
    <p class="pn-tally">
      <span>${releases.length} releases</span>
      <span>${commits} commits</span>
      <span>since ${esc(oldest.date)}</span>
    </p>
  </header>
 </div>

 <div class="pn-body">
  <ol class="pn-list">
${entries}
  </ol>

  <footer class="pn-foot">
    <span><span class="wm">mbrd</span> by valjdakosta</span>
    <a href="/">Back to the board</a>
  </footer>
 </div>
</main>
</body>
</html>
`;
}

// ---------------------------------------------------------------------------

const releases = parseSource(readFileSync(SOURCE, 'utf8'));
const page = buildPage(
  readFileSync(SHELL, 'utf8'),
  releases,
  releases.map(buildRelease).join('\n'),
);
writeFileSync(OUT, page);
console.log(`${releases.length} releases`);
console.log(`  ${OUT}  ${page.length} bytes`);

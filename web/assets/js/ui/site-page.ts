// The site's own pages, /patch and /privacy, over the board in a frame: the board
// stays up behind, so coming back loads nothing. Opened by address, or in a tab of
// its own, either is still the page alone. web/_headers lets only mbrd frame mbrd.

import { makeEl, markClosed, readToken } from '../util.ts';
import { homePath } from '../page.ts';
import { backIsNavigation } from '../platform/platform.ts';

interface SitePageDeps {
  /** A look changed a moment ago is stored late, and the page reads the store. */
  flushLook: () => void;
  checkUpdates: () => void;
}

const TITLES = { patch: 'Patch notes', privacy: 'Privacy' };
type SitePage = keyof typeof TITLES;

let deps: SitePageDeps | null = null;
let open: HTMLDialogElement | null = null;
/** Whether the open page has a history entry, for a desktop browser's Back. */
let entry = false;

export function initSitePages(given: SitePageDeps) {
  deps = given;
  // The sidebar's foot has real links, for a crawler and for a new tab.
  document.querySelector('.side-foot')?.addEventListener('click', e => {
    if (!(e instanceof MouseEvent) || !(e.target instanceof Element) || opensElsewhere(e)) return;
    const name = e.target.closest('a')?.getAttribute('href');
    if (name !== 'patch' && name !== 'privacy') return;
    e.preventDefault();
    openSitePage(name);
  });
  addEventListener('popstate', () => {
    if (!entry) return;
    entry = false;
    closeSitePage();
  });
}

const opensElsewhere = (e: MouseEvent) => e.ctrlKey || e.metaKey || e.shiftKey || e.altKey;

export function openSitePage(name: SitePage) {
  if (open) return;
  deps?.flushLook();
  const address = homePath() + name;
  const frame = makeEl('iframe');
  frame.title = TITLES[name];
  frame.src = address;
  // Its document is there well before its fonts are: a press on "Back" in between would open the board in the frame.
  let heard: Document | null = null;
  const listen = () => {
    const doc = frame.contentDocument;
    if (!doc || doc === heard || doc.URL === 'about:blank') return;
    heard = doc;
    doc.addEventListener('click', onPageClick);
    doc.addEventListener('keydown', e => { if (e.key === 'Escape') { markClosed(e); closeSitePage(); } });
  };
  const watch = () => { listen(); if (!heard && open === dlg) requestAnimationFrame(watch); };
  frame.addEventListener('load', () => {
    const doc = frame.contentDocument;
    // Not the page: offline, or a host that will not have it framed. By address, then.
    if (!doc?.querySelector('.pn')) { location.href = address; return; }
    listen();
    // A frame is told of no safe area, so it takes this window's.
    const fit = () => {
      for (const side of ['--safe-top', '--safe-right', '--safe-bottom', '--safe-left']) {
        doc.documentElement.style.setProperty(side, readToken(side));
      }
    };
    fit();
    frame.contentWindow?.addEventListener('resize', fit);
    frame.contentWindow?.focus();
  });
  const dlg = makeEl('dialog');
  dlg.id = 'site-page';
  dlg.setAttribute('aria-label', TITLES[name]);
  dlg.append(frame);
  dlg.addEventListener('close', () => {
    dlg.remove();
    open = null;
    if (entry) { entry = false; history.back(); }
  });
  document.body.append(dlg);
  open = dlg;
  dlg.showModal();
  watch();
  if (backIsNavigation()) {
    // Spread, so ui/board-path.ts still reads the board's level off the entry.
    history.pushState({ ...history.state, mbrdPage: true }, '');
    entry = true;
  }
}

/** Also before anything a shell asks of the board, which would happen unseen. */
export function closeSitePage() {
  open?.close();
}

function onPageClick(e: MouseEvent) {
  // SAFETY: a click in a document lands on a node of it. Not instanceof: the
  // frame's Element is not this window's.
  const link = (e.target as Element).closest?.('a');
  if (!link || opensElsewhere(e)) return;
  const to = new URL(link.href);
  if (to.origin !== location.origin) {
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  } else if (to.pathname === homePath()) {
    e.preventDefault();
    closeSitePage();
    if (to.hash === '#update') deps?.checkUpdates();
  }
}

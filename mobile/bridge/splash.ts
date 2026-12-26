// The page's half of the start screen (MbrdSplash.java): says where the boot
// cover's word is once its picture can be drawn, and whether the board is dark,
// which the clock over it and the next start screen follow. Never throws: Java
// gives up on its own.

import { call } from './native.ts';

const root = () => document.documentElement;

async function sayWhere(word: Element): Promise<void> {
  const picture = new Image();
  picture.src = `assets/img/splash-${root().dataset.scheme === 'dark' ? 'dark' : 'light'}.webp`;
  await picture.decode().catch(() => {});
  // The page can be parsed before the WebView has a size.
  while (!innerWidth) await new Promise(requestAnimationFrame);
  // From the middle, which the bars' padding does not move. A cover already on
  // its way out has no width, and the start screen then only fades.
  const box = word.getBoundingClientRect();
  const width = word.closest('#splash.is-done') ? 0 : box.width;
  await call('MbrdShell', 'splash', {
    below: (box.top + box.height / 2 - innerHeight / 2) * devicePixelRatio,
    width: width * devicePixelRatio,
  });
}

function sayScheme(): void {
  call('MbrdShell', 'splashScheme', { dark: root().dataset.scheme === 'dark' }).catch(() => {});
}

/** At document start, so the cover is waited for. index.html has set the scheme by then. */
export function installSplash(): void {
  const waiting = new MutationObserver(() => {
    const word = document.querySelector('.splash-word');
    if (!word) return;
    waiting.disconnect();
    sayWhere(word).catch(() => {});
    sayScheme();
    new MutationObserver(sayScheme).observe(root(), { attributeFilter: ['data-scheme'] });
  });
  waiting.observe(document, { childList: true, subtree: true });
  addEventListener('DOMContentLoaded', () => waiting.disconnect(), { once: true });
}

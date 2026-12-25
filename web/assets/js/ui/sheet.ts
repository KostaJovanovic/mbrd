// Show and hide a panel that is built when it opens (drawer, sticker pad,
// Playlist). A sheet appended a moment before the class is styled in the same
// pass as the append and simply appears; the read below separates the two
// passes, and is why this module exists.

/** How long to wait for the slide out before taking the node anyway. */
const EXIT_MS = 500;

/** Per element, so a quick close-and-reopen cannot drop the first one's backstop. */
const exits = new WeakMap<Element, number>();

/** Slide a freshly appended sheet in. Call after it is in the document. */
export function showSheet(el: HTMLElement): void {
  el.setAttribute('aria-hidden', 'false');
  void el.offsetWidth;
  el.classList.add('is-open');
}

/** Slide it out and take it away after — on the transition's own end where
 *  there is one, and on a timer where there is not. */
export function hideSheet(el: HTMLElement): void {
  el.setAttribute('aria-hidden', 'true');
  el.classList.remove('is-open');
  clearTimeout(exits.get(el));
  // Its own slide, not the fade that ends first or a child's bubbling up, and not
  // `{ once: true }`, which the fade would spend. Under reduced motion no slide
  // starts, so the fade is the end to wait for (quality.css).
  // SAFETY: only a CSSTransition has transitionProperty; on any other kind it
  // reads undefined and the comparison is false.
  const isSlide = (a: Animation) => (a as CSSTransition).transitionProperty === 'transform';
  const sliding = typeof el.getAnimations !== 'function' || el.getAnimations().some(isSlide);
  const last = sliding ? 'transform' : 'opacity';
  const onEnd = (e: TransitionEvent) => {
    if (e.target === el && e.propertyName === last) done();
  };
  const done = () => {
    clearTimeout(exits.get(el));
    exits.delete(el);
    el.removeEventListener('transitionend', onEnd);
    el.remove();
  };
  el.addEventListener('transitionend', onEnd);
  exits.set(el, setTimeout(done, EXIT_MS));
}

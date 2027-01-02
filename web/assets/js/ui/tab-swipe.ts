// A finger going sideways over the sidebar changes its tab. The tabs move as one
// strip with the finger, as the viewer's pictures do, and the strip has two ends:
// it never goes round. A slider's row stays the slider's (touchSliders(), controls.ts).

import { animMs, reducedMotion } from '../util.ts';
import { cssEase, DRAG_SLOP, give, SWIPE_FLICK, SWIPE_MIN } from './zoom-pan.ts';

/** `on` once the finger has gone sideways, `dx` how far the strip was pulled,
 *  `v` the finger's speed in px/ms at `t`. */
type Swipe = { id: number, x: number, y: number, on: boolean, dx: number, v: number, t: number };

/** `body` scrolls and holds one .side-panel for each tab; `show` opens one by its tab's id. */
export function swipeTabs(root: HTMLElement, body: HTMLElement, show: (id: string) => void): void {
  let swipe: Swipe | null = null;
  let runs: Animation[] = [];

  const panels = () => [...body.querySelectorAll<HTMLElement>(':scope > .side-panel')];
  const current = (all: HTMLElement[]) => all.findIndex(p => !p.hidden);

  /** Where each panel stands with the strip pulled `x`. A shorter tab stands
   *  lower by what the scroll will lose to it, so nothing jumps when it is alone. */
  const places = (all: HTMLElement[], x: number) => {
    const pad = getComputedStyle(body);
    const rest = body.clientHeight - parseFloat(pad.paddingTop) - parseFloat(pad.paddingBottom);
    return all.map((p, i) => {
      const scroll = Math.min(body.scrollTop, Math.max(0, p.offsetHeight - rest));
      return `${(i - current(all)) * body.clientWidth + x}px ${body.scrollTop - scroll}px`;
    });
  };
  const place = (all: HTMLElement[], x: number) => {
    places(all, x).forEach((at, i) => { all[i].style.translate = at; });
  };
  const stop = () => {
    for (const a of runs) a.cancel();
    runs = [];
  };
  /** Ease the strip from where it is to the tab that is open, which is then alone. */
  const settle = (all: HTMLElement[]) => {
    const from = all.map(p => p.style.translate);
    const alone = () => {
      runs = [];
      body.classList.remove('is-swiping');
      for (const p of all) p.style.translate = '';
    };
    const ms = reducedMotion() ? 0 : animMs();
    if (!ms) return void alone();
    place(all, 0);
    runs = all.map((p, i) => p.animate(
      [{ translate: from[i] }, { translate: p.style.translate }], { duration: ms, easing: cssEase() }));
    runs[0].addEventListener('finish', alone);
  };

  root.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'touch') return;
    // A second finger ends it: the strip goes back.
    if (swipe?.on) settle(panels());
    // SAFETY: the listener is on root, so the target is an element under it.
    const at = e.target as Element;
    const taken = at.closest('input[type="text"]') || at.closest('.field')?.querySelector('input[type="range"]');
    swipe = e.isPrimary && !taken
      ? { id: e.pointerId, x: e.clientX, y: e.clientY, on: false, dx: 0, v: 0, t: e.timeStamp }
      : null;
  });

  root.addEventListener('pointermove', e => {
    const s = swipe;
    if (!s || s.id !== e.pointerId) return;
    const all = panels();
    if (!s.on) {
      const dx = e.clientX - s.x, dy = e.clientY - s.y;
      if (Math.hypot(dx, dy) < DRAG_SLOP) return;
      if (Math.abs(dx) <= Math.abs(dy)) { swipe = null; return; }
      s.on = true;
      // From here, or the strip would jump by the slop. Caught mid-slide, from
      // where it is and not from where it was going.
      s.dx = runs.length ? parseFloat(getComputedStyle(all[current(all)]).translate) || 0 : 0;
      s.x = e.clientX - s.dx;
      s.t = e.timeStamp;
      stop();
      body.classList.add('is-swiping');
    }
    const dx = e.clientX - s.x, dt = e.timeStamp - s.t;
    if (dt > 0) s.v = 0.8 * ((dx - s.dx) / dt) + 0.2 * s.v;
    s.dx = dx;
    s.t = e.timeStamp;
    // No tab that way: it gives, and says the row ends here.
    place(all, all[current(all) - Math.sign(dx)] ? dx : give(dx, body.clientWidth));
  });

  const end = (e: PointerEvent) => {
    const s = swipe;
    if (!s || s.id !== e.pointerId) return;
    swipe = null;
    if (!s.on) return;
    const all = panels();
    // A flick counts if the finger was still moving, and the same way, as it lifted.
    const flick = Math.abs(s.v) > SWIPE_FLICK && Math.sign(s.v) === Math.sign(s.dx) && e.timeStamp - s.t < 80;
    const next = all[current(all) - Math.sign(s.dx)];
    if (e.type === 'pointerup' && next && (Math.abs(s.dx) >= SWIPE_MIN || flick)) show(next.id.replace(/^panel-/, ''));
    settle(all);
  };
  root.addEventListener('pointerup', end);
  root.addEventListener('pointercancel', end);
}

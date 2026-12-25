// The cleaning game's opening: black screen, the date rolling until lost, a few
// lines, then a star opens onto the dealt board. Owns only its overlay; clean.ts
// routes the keys.

import { div, makeEl } from '../../util.ts';
import { shape } from './art.ts';
import { cue } from './sound.ts';

/** One bubble each; a bubble in parts waits for a click between parts. */
const LINES: readonly (readonly string[])[] = [
  ['Wait.', ' You came back?'],
  ["It's been such a long time..."],
  ['We should have never lost hope...'],
  ["Alright, let's get this place cleaned up!"],
];

/** The black coming up, and the date after it. */
const DARK_MS = 700;
const DATE_IN_MS = 1300;
/** How long the date runs for. */
const SPIN_MS = 4800;
/** Share of the spin after which the line shivers. */
const BLUR_FROM = 0.45;
/** Longest digit streak in pixels, or the line smears grey. */
const BLUR_MAX = 9;
/** Days a second at the start, and its exponential growth rate. */
const RATE_START = 1.4;
const RATE_GROW = 2.1;
/** The lost date on screen before anybody speaks. */
const LOST_MS = 1100;

/** How long `advance()` ignores presses, so an extra tap of the seven-tap way
 *  in (TAP_GAP_MS in ./konami.ts is 600) does not skip anything. */
const DEAF_MS = 1000;

/** A letter, and the extra beat after a stop or a comma. */
const CHAR_MS = 32;
const STOP_MS = 220;
const COMMA_MS = 130;

/** The star pops past the peephole, then opens all the way. It only ever grows:
 *  a stop reads as failing. */
const POP_MS = 380;
const OPEN_MS = 1000;
const PEEK = 9;
/** How far past the peephole the pop coasts, as a share of it. */
const OVERSHOOT = 0.14;
/** Share of the pop's speed that is still there when it hands over to the open. */
const COAST = 0.15;
/** Where the star starts turned, and how far it turns in all. */
const TURN_FROM = -40;
const TURN = 140;
/** Big enough that the star's inner radius (0.45) clears any window's corners
 *  (70.7 viewBox units). */
const COVER = 170;

export type Intro = {
  /** Enter, Space or a click: finish the line being typed, or go on. */
  advance(): void,
  /** Escape: straight to the star. */
  skip(): void,
  /** The mode closing under it: everything gone, and nobody told. */
  stop(): void,
};

/** Every layer's square, past the viewBox on all sides. */
const SQUARE = { x: '-50', y: '-50', width: '200', height: '200' };

const pad = (n: number, w: number) => String(n).padStart(w, '0');
const stamp = (d: Date) =>
  `${pad(d.getFullYear(), 4)}.${pad(d.getMonth() + 1, 2)}.${pad(d.getDate(), 2)}`;

/** A five-pointed star round the origin, outer radius 1. */
function starPath(): string {
  let d = '';
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 0.45 : 1;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    d += `${i ? 'L' : 'M'}${(Math.cos(a) * r).toFixed(3)} ${(Math.sin(a) * r).toFixed(3)}`;
  }
  return d + 'Z';
}

/** Play it. `motion` false (quality or reduced motion) keeps the words and drops
 *  the movement. `onDark` fires once the black is fully up, for anything that
 *  must happen unseen; `onDone` when the star has finished. */
export function playIntro(onDone: () => void, motion: boolean, onDark: () => void = () => {}): Intro {
  const timers = new Set<ReturnType<typeof setTimeout>>();
  /** When the overlay went up, for DEAF_MS. */
  const bornAt = performance.now();
  let raf = 0;
  let phase: 'dark' | 'date' | 'lost' | 'talk' | 'reveal' | 'gone' = 'dark';
  const later = (fn: () => void, ms: number) => {
    const t = setTimeout(() => { timers.delete(t); fn(); }, ms);
    timers.add(t);
  };
  const frames = (step: (now: number) => boolean) => {
    const loop = (now: number) => { raf = step(now) ? requestAnimationFrame(loop) : 0; };
    raf = requestAnimationFrame(loop);
  };

  // ---- the overlay ----
  const root = div('clean-intro');
  // `slice` covers any window shape without distorting the star.
  const sheet = shape('svg', {
    class: 'clean-intro-sheet', viewBox: '0 0 100 100',
    preserveAspectRatio: 'xMidYMid slice', 'aria-hidden': 'true',
  });
  const mask = shape('mask', { id: 'clean-intro-hole', maskUnits: 'userSpaceOnUse', ...SQUARE });
  // Slightly rounded points.
  const star = shape('path', {
    d: starPath(), fill: 'black', stroke: 'black', 'stroke-width': '0.12', 'stroke-linejoin': 'round',
    transform: 'translate(50 50) scale(0)',
  });
  mask.append(shape('rect', { ...SQUARE, fill: 'white' }), star);
  const defs = shape('defs', {});
  defs.append(mask);
  sheet.append(defs, shape('rect', { ...SQUARE, class: 'clean-intro-dark', mask: 'url(#clean-intro-hole)' }));

  const stage = div('clean-intro-stage');
  const date = div('clean-intro-date');
  // Decoration: a screen reader would hear a column of rolling digits.
  date.setAttribute('aria-hidden', 'true');
  const today = new Date();
  const dayAt = (n: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + n);
  // One reel per digit: a strip of 0-9 twice, high to low, so it always rolls
  // forward and down. Each has its own SVG blur (CSS blur() cannot be vertical
  // only), in a separate svg so the mask sheet's viewBox does not scale it.
  const fx = shape('svg', { class: 'clean-intro-fx', 'aria-hidden': 'true' });
  const fxDefs = shape('defs', {});
  fx.append(fxDefs);
  const reels: (HTMLElement | null)[] = [];
  const smears: (SVGFEGaussianBlurElement | null)[] = [];
  /** The blur each reel is wearing, so an unchanged one is not written again. */
  const smeared: number[] = [];
  for (const ch of stamp(today)) {
    if (ch === '.') {
      date.append('.');
      reels.push(null);
      smears.push(null);
      continue;
    }
    const cell = makeEl('span', 'clean-intro-cell');
    const reel = makeEl('span', 'clean-intro-reel');
    for (let i = 0; i < 20; i++) {
      const d = document.createElement('span');
      d.textContent = String((19 - i) % 10);
      reel.append(d);
    }
    const id = `clean-intro-smear-${reels.length}`;
    const filter = shape('filter', { id });
    const blur = shape('feGaussianBlur', { stdDeviation: '0 0' });
    filter.append(blur);
    fxDefs.append(filter);
    cell.append(reel);
    date.append(cell);
    reels.push(reel);
    smears.push(blur);
  }
  // `at` is the digit showing, 0-19, fractional between two. Strip item k shows
  // (19 - k) % 10.
  const roll = (i: number, at: number) => { reels[i]!.style.transform = `translateY(${(at - 19).toFixed(3)}em)`; };
  [...stamp(today)].forEach((ch, i) => { if (reels[i]) roll(i, Number(ch)); });

  /** Blur a reel by how far it moved this frame: half, since a Gaussian's
   *  deviation is about half its streak. */
  const smearBy = (i: number, digits: number, em: number) => {
    const blur = smears[i];
    const reel = reels[i];
    if (!blur || !reel) return;
    const px = Math.min(BLUR_MAX, Math.abs(digits) * em * 0.5);
    // Quantised and written only on change (per reel per frame); a still reel
    // gets no filter.
    const want = Math.round(px * 5) / 5;
    if (want === smeared[i]) return;
    smeared[i] = want;
    if (want < 0.2) { reel.style.filter = ''; return; }
    blur.setAttribute('stdDeviation', `0 ${want.toFixed(1)}`);
    reel.style.filter = `url(#clean-intro-smear-${i})`;
  };
  // A screen reader hears the whole line once, not letter by letter.
  const bubble = div('clean-intro-say');
  const typed = document.createElement('p');
  typed.setAttribute('aria-hidden', 'true');
  const heard = makeEl('p', 'clean-intro-heard');
  heard.setAttribute('aria-live', 'polite');
  const next = makeEl('span', 'clean-intro-next');
  next.setAttribute('aria-hidden', 'true');
  bubble.append(typed, heard, next);
  stage.append(date, bubble);
  root.append(sheet, fx, stage);
  root.addEventListener('pointerdown', e => {
    e.preventDefault();
    e.stopPropagation();
    if (e.button === 0) advance();
  });
  document.body.append(root);
  // Force a layout so the transparent start is committed; a later frame is not
  // enough and the black arrives at once.
  void root.offsetWidth;
  root.classList.add('is-in');

  // Tell onDark once, on transitionend or a timer: a background tab or cut
  // animation may never fire the event.
  let dark = false;
  const covered = () => {
    if (dark) return;
    dark = true;
    onDark();
  };
  root.addEventListener('transitionend', e => {
    if (e.target === root && e.propertyName === 'opacity') covered();
  });
  // Not in `timers`: reveal() clears those, and an early skip would leave the
  // mess hidden for the whole session. Only stop() clears it.
  const darkAt = setTimeout(covered, DARK_MS);

  // ---- the date ----
  let spinFrom = 0;
  let offset = 0;
  let last = 0;
  /** Each reel's position last frame, for the smear. */
  let stood: number[] = [];
  /** A digit's height in pixels, read once to avoid a style flush per frame. */
  let emPx = 0;

  function spin(now: number): boolean {
    if (phase !== 'date') return false;
    if (!spinFrom) {
      spinFrom = now;
      last = now;
      emPx = parseFloat(getComputedStyle(date).fontSize) || 64;
      stood = [...stamp(today)].map(ch => (ch === '.' ? 0 : Number(ch)));
    }
    const s = (now - spinFrom) / 1000;
    offset += RATE_START * Math.exp(RATE_GROW * s) * ((now - last) / 1000);
    last = now;
    if (now - spinFrom >= SPIN_MS) { lose(); return false; }
    // Changing digits roll together like an odometer, with a hold at the start
    // of each day so slow days read as steps.
    const whole = Math.floor(offset);
    const from = stamp(dayAt(whole));
    const to = stamp(dayAt(whole + 1));
    const f = offset - whole;
    const e = f < 0.3 ? 0 : (f - 0.3) / 0.7;
    const k = e * e * (3 - 2 * e);
    for (let i = 0; i < from.length; i++) {
      if (!reels[i]) continue;
      const a = Number(from[i]);
      const b = Number(to[i]);
      const at = a + ((b >= a ? b : b + 10) - a) * k;
      roll(i, at);
      // Digits moved this frame, wrapped so 9.8 to 0.1 is forward.
      let moved = at - (stood[i] ?? at);
      if (moved < -5) moved += 10;
      else if (moved > 5) moved -= 10;
      smearBy(i, moved, emPx);
      stood[i] = at;
    }
    // A growing shiver of the whole line as it loses the thread.
    const lost = Math.max(0, (now - spinFrom) / SPIN_MS - BLUR_FROM) / (1 - BLUR_FROM);
    date.style.translate = lost > 0 ? `${((Math.random() - 0.5) * lost * 6).toFixed(1)}px 0` : '';
    return true;
  }

  function lose() {
    if (phase !== 'date' && phase !== 'dark') return;
    phase = 'lost';
    date.textContent = '????.??.??';
    date.style.translate = '';
    date.classList.add('is-shown', 'is-lost');
    later(talk, LOST_MS);
  }

  later(() => {
    if (phase !== 'dark') return;
    phase = 'date';
    date.classList.add('is-shown');
    later(() => {
      if (phase !== 'date') return;
      if (motion) frames(spin);
      else lose();
    }, DATE_IN_MS);
  }, DARK_MS);

  // ---- the talking ----
  let line = -1;
  let part = 0;
  let shown = 0;
  let typing = false;
  const whole = () => LINES[line]!.join('');
  /** Where the part being typed ends, in the whole bubble's letters. */
  const partEnd = () => LINES[line]!.slice(0, part + 1).join('').length;

  function talk() {
    if (phase !== 'lost') return;
    phase = 'talk';
    bubble.classList.add('is-shown');
    say(0);
  }

  function say(i: number) {
    line = i;
    part = 0;
    shown = 0;
    typed.textContent = '';
    heard.textContent = whole();
    speak();
  }

  /** Type the current part, on from what is already in the bubble. */
  function speak() {
    bubble.classList.remove('is-ready');
    if (!motion) { done(); return; }
    typing = true;
    type();
  }

  function type() {
    if (!typing || phase !== 'talk') return;
    const text = whole();
    shown++;
    typed.textContent = text.slice(0, shown);
    if (shown >= partEnd()) { done(); return; }
    const ch = text[shown - 1]!;
    // Every other letter, quietly: a voice, not a typewriter.
    if (shown % 2 && ch !== ' ') cue('say', { volume: 0.55 });
    later(type, ch === '.' || ch === '?' || ch === '!' ? STOP_MS : ch === ',' ? COMMA_MS : CHAR_MS);
  }

  function done() {
    typing = false;
    shown = partEnd();
    typed.textContent = whole().slice(0, shown);
    bubble.classList.add('is-ready');
  }

  // ---- the star ----
  function reveal() {
    if (phase === 'reveal' || phase === 'gone') return;
    phase = 'reveal';
    typing = false;
    for (const t of timers) clearTimeout(t);
    timers.clear();
    cancelAnimationFrame(raf);
    root.classList.add('is-leaving');
    if (!motion) {
      root.classList.add('is-fading');
      later(finish, 450);
      return;
    }
    later(() => {
      let from = 0;
      let opened = false;
      cue('pick', { volume: 0.3 });
      const total = POP_MS + OPEN_MS;
      const coasted = PEEK * (1 + OVERSHOOT);
      // The open starts at the pop's end speed; scale grows exponentially there,
      // hence the log.
      const lead = Math.min(1, (COAST * OPEN_MS) / (POP_MS * Math.log(COVER / coasted)));
      frames(now => {
        if (!from) from = now;
        const t = now - from;
        let s: number;
        if (t < POP_MS) {
          // Fast out, slowing a little past the peephole.
          const k = t / POP_MS;
          s = coasted * ((1 - COAST) * (1 - (1 - k) ** 3) + COAST * k);
        } else {
          const k = Math.min(1, (t - POP_MS) / OPEN_MS);
          if (!opened) { opened = true; cue('rise', { volume: 0.3 }); }
          // Exponential in scale reads as an even rush; eased on top, it gathers pace.
          s = coasted * (COVER / coasted) ** (lead * k + (1 - lead) * k * k);
        }
        // One turn under the whole thing, gathering pace with the open.
        const turn = TURN_FROM + TURN * Math.min(1, t / total) ** 1.6;
        star.setAttribute('transform', `translate(50 50) rotate(${turn.toFixed(1)}) scale(${s.toFixed(2)})`);
        if (t >= total) { finish(); return false; }
        return true;
      });
    }, 260);
  }

  function finish() {
    if (phase === 'gone') return;
    phase = 'gone';
    // A fast skip can beat the timer; the mess must be there before the board
    // is handed over.
    covered();
    root.remove();
    onDone();
  }

  // ---- what clean.ts calls ----
  function advance() {
    // See DEAF_MS.
    if (performance.now() - bornAt < DEAF_MS) return;
    if (phase === 'dark' || phase === 'date') {
      // Skip the running date to the lines.
      cancelAnimationFrame(raf);
      raf = 0;
      phase = 'date';
      lose();
      return;
    }
    if (phase !== 'talk') return;
    if (typing) { done(); return; }
    if (part < LINES[line]!.length - 1) { part++; speak(); return; }
    if (line < LINES.length - 1) say(line + 1);
    else reveal();
  }

  return {
    advance,
    skip: reveal,
    stop() {
      phase = 'gone';
      clearTimeout(darkAt);
      for (const t of timers) clearTimeout(t);
      timers.clear();
      cancelAnimationFrame(raf);
      root.remove();
    },
  };
}

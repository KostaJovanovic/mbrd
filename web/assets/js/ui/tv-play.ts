// The TV in its box, to play with: the dial and the strip tune it, the sliders
// slide, the buttons spoil the picture, the glass bends under a finger. Only the
// big one; the TV on the board stays a drawing (canvas/tv.ts).

import { quality } from '../quality.ts';
import { CHANNELS, tvIsOn } from '../tv.ts';
import { dialAt, FADER, put, say, SCREEN, SET, setTvChannel, slide, tuneTv, tvChannel } from '../canvas/tv.ts';
import { clamp, reducedMotion, svgEl, uid } from '../util.ts';
import { onTouch } from '../canvas/viewport.ts';
import { BALL, BAT, COURT, isWon, newGame, play } from './tv-tennis.ts';

/** Something the dial finds. `at` is its place, in channels from the first. */
export type Spot = { at: number, name: string, picture: string };

const STATIONS: Spot[] = CHANNELS.map((c, i) => ({ at: i, name: c.name, picture: c.picture }));
const TENNIS: Spot = { at: 2.5, name: 'Tennis', picture: '' };
/** Found by turning past the stations. The card says nothing about them. */
const HIDDEN: Spot[] = [{ at: 0.5, name: 'Test card', picture: 'testcard' }, TENNIS, { at: 3.5, name: 'Fireplace', picture: 'fire' }];
const SPOTS = [...STATIONS, ...HIDDEN];
const FIRST = -0.3, LAST = CHANNELS.length - 0.7;

/** What is received at a place on the dial, and how much of it is static, 0 to 1. */
export function reception(at: number): { spot: Spot, snow: number } {
  const spot = SPOTS.reduce((a, b) => (Math.abs(b.at - at) < Math.abs(a.at - at) ? b : a));
  const [clear, lost] = HIDDEN.includes(spot) ? [0.04, 0.16] : [0.07, 0.28];
  return { spot, snow: clamp((Math.abs(spot.at - at) - clear) / (lost - clear), 0, 1) };
}

export type TvPlay = {
  /** The channel on, or the last one that was, in between. */
  channel(): number,
  /** Straight to a station, through a blink of static. */
  go(to: number): void,
  /** True until just after a drag ends: its click must not shut the box. */
  busy(): boolean,
  /** It has gone on or off: what moves on it may have to start. */
  wake(): void,
  stop(): void,
};

/** How wide a finger's dent is, and how deep. Deeper than a third of the width
 *  and the picture folds over itself. */
const BEND_R = 88, BEND = 44;

/** A picture drawn point by point, as an address an SVG can use. */
function drawn(w: number, h: number, at: (x: number, y: number) => [number, number, number]): string {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  if (!g) return '';
  const px = g.createImageData(w, h);
  for (let i = 0; i < w * h; i++) px.data.set([...at(i % w, Math.floor(i / w)), 255], i * 4);
  g.putImageData(px, 0, 0);
  return c.toDataURL();
}
/** The two of them, drawn the first time a box opens and kept: static, and the
 *  map of a finger's dent. */
let snowPic = '', dentPic = '';
const snowHref = () => snowPic ||= drawn(200, 150, () => { const v = Math.random() ** 1.4 * 235; return [v, v, v]; });
const dentHref = () => dentPic ||= drawn(128, 128, (x, y) => {
  const dx = (x - 63.5) / 63.5, dy = (y - 63.5) / 63.5, r = Math.hypot(dx, dy) || 1, k = r < 1 ? Math.sin(Math.PI * r) / r * 127 : 0;
  return [128 + dx * k, 128 + dy * k, 128];
});

/** Black and white, wrong colours, both (a green screen) or neither, times the light. */
function colours(grey: boolean, wrong: boolean, light: number): string {
  const lum = [0.3, 0.59, 0.11];
  const rows = grey ? [1, 1, 1].map((_, i) => lum.map(v => v * (wrong ? [0.3, 1.15, 0.45][i] : 1)))
    : wrong ? [[0, 0, 1], [1, 0, 0], [0, 1, 0]] : [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  return [...rows.map(r => [...r.map(v => (v * light).toFixed(3)), 0, 0].join(' ')), '0 0 0 1 0'].join(' ');
}

/** Make this TV work. `changed` is called when another channel is on, `power` by the orange button. */
export function playTv(svg: SVGSVGElement, { changed, power }: { changed: () => void, power: () => void }): TvPlay {
  const life = new AbortController(), { signal } = life;
  const calm = !quality.motion || reducedMotion();
  const get = (s: string) => svg.querySelector<SVGGElement>(s)!;
  svg.classList.add('is-live');
  svg.setAttribute('role', 'group');

  // ── The picture: everything on it in one group, which the filter bends.
  const id = uid('tvp'), pic = get('.tv-pic');
  const all = svgEl('g'), roller = svgEl('g'), shown = svgEl('g', { id: `${id}s` });
  const image = svg.querySelector<SVGImageElement>('.tv-clip')!;
  const still = svgEl('image', { class: 'tv-snow', width: 500, height: 375, x: SCREEN.x - 60, y: SCREEN.y - 50,
    preserveAspectRatio: 'none', href: snowHref() });
  const court = svgEl('g', { transform: `translate(${SCREEN.x} ${SCREEN.y})` });
  const box = (x: number, y: number, width: number, height: number, fill = '#e9efe9') => svgEl('rect', { x, y, width, height, fill });
  const you = box(COURT.w - BAT.inset - BAT.w, 0, BAT.w, BAT.h), it = box(BAT.inset, 0, BAT.w, BAT.h), ball = box(0, 0, BALL, BALL);
  const score = [0.38, 0.62].map(x => svgEl('text', { class: 'tv-score', x: COURT.w * x, y: 52, 'text-anchor': 'middle' }));
  court.append(box(-10, -10, COURT.w + 20, COURT.h + 20, '#0f1512'),
    svgEl('path', { d: `M${COURT.w / 2} -4V${COURT.h + 4}`, stroke: '#e9efe9', 'stroke-width': 3, 'stroke-dasharray': '9 9', opacity: 0.6 }), ...score, you, it, ball);
  // How to play, beside your bat until an arrow is pressed.
  const hint = svgEl('path', { d: 'M-7 -5 0 -14 7 -5ZM-7 5 0 14 7 5Z', fill: '#e9efe9' });
  court.append(hint);
  const volume = svgEl('g', { class: 'tv-volume' });
  const word = svgEl('text', { x: SCREEN.x + 26, y: SCREEN.y + 214 });
  word.textContent = 'VOLUME';
  const bars = Array.from({ length: 16 }, (_, i) => svgEl('rect', { x: SCREEN.x + 26 + i * 18, y: SCREEN.y + 222, width: 11, height: 15 }));
  volume.append(word, ...bars);

  const old = [...pic.children];
  pic.append(all);
  all.append(roller, ...old.filter(n => n !== image), volume);
  roller.append(shown);
  shown.append(image, court, still);

  // A finger pulls the picture under it towards itself. The map says which way
  // each point moves, red across and green down, with grey for not at all.
  const filter = svgEl('filter', { id: `${id}f`, filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB',
    x: SCREEN.x - 10, y: SCREEN.y - 10, width: SCREEN.w + 20, height: SCREEN.h + 20 });
  const matrix = svgEl('feColorMatrix', { in: 'SourceGraphic', result: 'c' });
  const dent = svgEl('feImage', { width: BEND_R * 2, height: BEND_R * 2, preserveAspectRatio: 'none', result: 'd', href: dentHref() });
  const merge = svgEl('feMerge', { result: 'm' });
  merge.append(svgEl('feMergeNode', { in: 'g' }), svgEl('feMergeNode', { in: 'd' }));
  const bend = svgEl('feDisplacementMap', { in: 'c', in2: 'm', xChannelSelector: 'R', yChannelSelector: 'G', scale: 0 });
  filter.append(matrix, svgEl('feFlood', { 'flood-color': 'rgb(128,128,128)', result: 'g' }), dent, merge, bend);
  svg.querySelector('defs')!.append(filter);

  // ── What is where.
  let at = tvChannel(), [sound, light] = SET;
  let game: ReturnType<typeof newGame> | null = null;
  /** Seconds of static left of a change made from the card. */
  let zap = 0;
  let played = false;
  let sweep: { from: number, to: number, t: number } | null = null;
  let last = at;
  const press = { x: 0, y: 0, on: false, by: 0, v: 0 };
  const keys = { grey: false, wrong: false, roll: false };
  const here = () => { const { spot, snow } = reception(at); return snow < 0.5 ? spot : null; };

  function paintLook(): void {
    const b = light < 0.65 ? 0.12 + light / 0.65 * 0.88 : 1 + (light - 0.65) * 2.6;
    const plain = !keys.grey && !keys.wrong && Math.abs(b - 1) < 0.01 && !press.by && !press.v && !press.on;
    put(matrix, 'values', colours(keys.grey, keys.wrong, b));
    if (plain) all.removeAttribute('filter'); else put(all, 'filter', `url(#${id}f)`);
  }

  function paintTune(): void {
    const { spot, snow } = reception(at), much = zap > 0 ? 1 : snow, now = here();
    tuneTv(svg, { at, picture: spot.picture, number: now && !HIDDEN.includes(now) ? String(now.at + 1) : '' });
    still.style.display = much ? '' : 'none';
    still.style.opacity = String(much);
    image.style.display = spot.picture && much < 1 ? '' : 'none';
    court.style.display = spot === TENNIS && much < 1 ? '' : 'none';
    if (!much) image.removeAttribute('transform');
    const dial = get('.tv-dial');
    dial.setAttribute('aria-valuenow', (at + 1).toFixed(1));
    dial.setAttribute('aria-valuetext', now?.name ?? 'Static');
    // Not for what a sweep only passes, or the card would flicker.
    if (now && !HIDDEN.includes(now) && now.at !== last && !sweep) { last = now.at; changed(); }
    wake();
  }

  function paintGame(): void {
    const g = game ?? newGame();
    put(you, 'y', String(g.you - BAT.h / 2));
    put(it, 'y', String(g.it - BAT.h / 2));
    put(ball, 'x', String(g.x - BALL / 2));
    put(ball, 'y', String(g.y - BALL / 2));
    ball.style.display = isWon(g) ? 'none' : '';
    hint.style.display = g.alone || played ? 'none' : '';
    put(hint, 'transform', `translate(${COURT.w - BAT.inset - BAT.w - 22} ${g.you})`);
    say(score[0], String(g.score.it));
    say(score[1], String(g.score.you));
  }

  function tune(to: number): void {
    game = null;
    zap = 0;
    at = clamp(to, FIRST, LAST);
    paintTune();
  }

  /** The hand is off it: onto what is close, as a set holds a station by itself. */
  function rest(): void {
    if (game || sweep) return;
    const { spot } = reception(at), off = Math.abs(spot.at - at);
    if (off > (HIDDEN.includes(spot) ? 0.13 : 0.2)) return;
    if (off > 0.001) { sweepTo(spot.at); return; }
    at = spot.at;
    if (spot === TENNIS) { game = newGame(onTouch()); paintGame(); }
    // The TV on the board stands on the last station found.
    else if (STATIONS.includes(spot) && spot.at !== tvChannel()) setTvChannel(spot.at);
    paintTune();
  }

  function sweepTo(to: number): void {
    if (calm) { sweep = null; tune(to); rest(); return; }
    game = null;
    sweep = { from: at, to, t: 0 };
    wake();
  }

  // Wherever the focus is in the box: left and right are the channel before and
  // the next one, and the bat goes while up or down is held.
  const arrow = (e: KeyboardEvent) => ({ ArrowUp: -1, ArrowDown: 1 }[e.key] ?? 0);
  addEventListener('keydown', e => {
    const way = arrow(e), by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!(by || way && game) || !tvIsOn() || e.ctrlKey || e.metaKey || e.altKey) return;
    // Not the keys of a question over this box.
    if (e.target instanceof Element && (e.target.closest('dialog') ?? svg.closest('dialog')) !== svg.closest('dialog')) return;
    e.preventDefault();
    e.stopPropagation();
    if (by) { step(by); return; }
    if (!game) return;
    game.alone = false;
    game.push = way;
    played = true;
  }, { signal, capture: true });
  addEventListener('keyup', e => { if (game && arrow(e) === game.push) game.push = 0; }, { signal, capture: true });
  addEventListener('blur', () => { if (game) game.push = 0; }, { signal });

  // ── One loop, which runs only while something moves.
  let raf = 0, then = 0, flick = 0, nap = 0;
  function wake(): void { if (!raf && !signal.aborted) { then = 0; raf = requestAnimationFrame(frame); } }
  function frame(ms: number): void {
    raf = 0;
    clearTimeout(nap);
    const dt = then ? Math.min(0.05, (ms - then) / 1000) : 1 / 60;
    let more = false;
    if (sweep) {
      const s = sweep, far = Math.abs(s.to - s.from);
      s.t = Math.min(1, s.t + dt / (0.16 + 0.24 * Math.min(2, far)));
      const e = s.t < 0.5 ? 2 * s.t * s.t : 1 - (2 - 2 * s.t) ** 2 / 2;
      tune(s.from + (s.to - s.from) * e);
      if (s.t === 1) { sweep = null; at = s.to; rest(); } else more = true;
    }
    if (zap > 0) { zap -= dt; if (zap <= 0) paintTune(); else more = true; }
    const much = !tvIsOn() ? 0 : zap > 0 ? 1 : reception(at).snow;
    const snowing = much > 0 && !calm;
    if (snowing) {
      if (ms - flick > 40) {
        flick = ms;
        still.setAttribute('x', String(SCREEN.x - 10 - Math.random() * 130));
        still.setAttribute('y', String(SCREEN.y - 10 - Math.random() * 90));
        image.setAttribute('transform', `translate(${(Math.random() - 0.5) * 12 * much} 0)`);
      }
    }
    if (game && tvIsOn()) { play(game, dt); paintGame(); more = true; }
    if (press.on || press.by || press.v) {
      const goal = press.on ? 1 : 0;
      if (calm) { press.by = goal; press.v = 0; }
      else {
        // A loose spring, so letting go leaves the picture wobbling.
        press.v += ((goal - press.by) * 260 - press.v * 9) * dt;
        press.by += press.v * dt;
        // Still, held or let go: nothing to draw until the finger moves (hold() wakes it).
        if (Math.abs(goal - press.by) < 0.004 && Math.abs(press.v) < 0.05) { press.by = goal; press.v = 0; }
      }
      put(dent, 'x', String(press.x - BEND_R));
      put(dent, 'y', String(press.y - BEND_R));
      put(bend, 'scale', String(-BEND * press.by));
      paintLook();
      if (press.by !== goal || press.v) more = true;
    }
    then = ms;
    if (signal.aborted || raf) return;
    if (more) raf = requestAnimationFrame(frame);
    // Static alone jumps every 40 ms, so it sleeps through the frames between.
    else if (snowing) nap = window.setTimeout(wake, Math.max(0, 35 - (ms - flick)));
  }

  // ── Hands.
  let held = 0;
  const place = (e: MouseEvent) => new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
  /** A press on a part, followed until it is let go. `down` answers what a move does. */
  function hold(node: SVGElement, down: (p: DOMPoint) => (p: DOMPoint) => void, up = () => {}): void {
    let move: ((p: DOMPoint) => void) | null = null, finger = -1;
    node.addEventListener('pointerdown', e => {
      if (e.button || move) return;
      node.setPointerCapture(e.pointerId);
      finger = e.pointerId;
      held++;
      node.classList.add('is-held');
      move = down(place(e));
    }, { signal });
    node.addEventListener('pointermove', e => { if (e.pointerId === finger) move?.(place(e)); }, { signal });
    node.addEventListener('lostpointercapture', e => {
      if (e.pointerId !== finger || !move) return;
      move = null;
      finger = -1;
      node.classList.remove('is-held');
      setTimeout(() => { held--; });
      up();
    }, { signal });
  }
  /** A knob turned by going round its middle: `by` is in degrees, clockwise. */
  function turning(node: SVGGElement, does: (by: number) => void, up?: () => void): void {
    const x = Number(node.dataset.x), y = Number(node.dataset.y);
    // Null too near the middle, where a hair's move is half a turn.
    const angle = (p: DOMPoint) => (Math.hypot(p.x - x, p.y - y) < 3 ? null : Math.atan2(p.y - y, p.x - x));
    hold(node, p => {
      let was = angle(p);
      return q => {
        const now = angle(q);
        if (was !== null && now !== null) does(Math.atan2(Math.sin(now - was), Math.cos(now - was)) * 180 / Math.PI);
        was = now;
      };
    }, up);
  }
  const slider = (node: SVGElement, label: string, min: number, max: number) => {
    for (const [k, v] of Object.entries({ role: 'slider', tabindex: 0, 'aria-label': label, 'aria-valuemin': min, 'aria-valuemax': max })) node.setAttribute(k, String(v));
  };
  /** Arrow keys, kept from the board's own. */
  const byKey = (node: SVGElement, does: (key: string) => boolean) => node.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || !does(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
  }, { signal });
  /** The wheel over a part turns it, and it rests once the wheel has. */
  const byWheel = (node: SVGElement, does: (by: number) => void, after = () => {}) => {
    let timer = 0;
    node.addEventListener('wheel', e => {
      if (e.ctrlKey) return;
      e.preventDefault();
      does(clamp(-e.deltaY * (e.deltaMode ? 30 : 1), -500, 500));
      clearTimeout(timer);
      timer = window.setTimeout(() => { if (!signal.aborted) after(); }, 320);
    }, { signal, passive: false });
  };

  // More to take hold of than is drawn, for a finger.
  const reach = (node: SVGElement, shape: SVGElement) => { shape.setAttribute('class', 'tv-reach'); node.append(shape); };
  for (const node of svg.querySelectorAll<SVGGElement>('.tv-dial, .tv-key')) {
    const c = node.querySelector('.tv-cap') ?? node.querySelector('circle')!, big = node.matches('.tv-dial');
    reach(node, svgEl('circle', { cx: c.getAttribute('cx')!, cy: node.dataset.y ?? c.getAttribute('cy')!, r: big ? 22 : 9.3 }));
  }
  const dial = get('.tv-dial'), strip = get('.tv-strip');
  reach(strip, svgEl('rect', { x: 10, y: 295, width: 372, height: 28 }));
  slider(dial, 'Tuning', 1, CHANNELS.length);
  turning(dial, by => { sweep = null; tune(at + by / 60); }, rest);
  byWheel(dial, by => { sweep = null; tune(at + by * 0.0008); }, rest);
  byKey(dial, key => {
    const by = { ArrowUp: 1, ArrowDown: -1 }[key];
    if (!by) return false;
    sweep = null;
    tune(Math.round((at + by / 10) * 10) / 10);
    if (Math.abs(reception(at).spot.at - at) < 0.01) rest();
    return true;
  });
  hold(strip, p => { sweep = null; tune(dialAt(p.x)); return q => tune(dialAt(q.x)); }, rest);
  byWheel(strip, by => { sweep = null; tune(at + by * 0.0008); }, rest);

  let hush = 0;
  const fader = (node: SVGGElement, label: string, now: () => number, set: (v: number) => void) => {
    const paint = () => {
      slide(node, now());
      node.setAttribute('aria-valuenow', String(Math.round(now() * 16)));
    };
    const to = (v: number) => { set(clamp(v, 0, 1)); paint(); };
    slider(node, label, 0, 16);
    node.setAttribute('aria-orientation', 'vertical');
    hold(node, p => {
      // The cap comes to a press beside it, and stays put under one on it.
      const under = 1 - (p.y - FADER.top) / FADER.length, from = Math.abs(under - now()) * FADER.length < 6 ? now() : under;
      to(from);
      return q => to(from + (p.y - q.y) / FADER.length);
    });
    byWheel(node, by => to(now() + by * 0.0006));
    byKey(node, key => {
      const by = { ArrowUp: 1, ArrowDown: -1 }[key];
      if (by) to(now() + by / 16);
      return !!by;
    });
    paint();
  };
  const faders = svg.querySelectorAll<SVGGElement>('.tv-fader');
  for (const [i, node] of faders.entries()) reach(node, svgEl('rect', { x: 390.5 + i * 20, y: FADER.top - 9, width: 19, height: FADER.length + 18, rx: 3 }));
  fader(faders[0], 'Sound', () => sound, v => {
    sound = v;
    const loud = Math.round(v * 16);
    bars.forEach((b, i) => b.classList.toggle('is-lit', i < loud));
    word.textContent = loud ? 'VOLUME' : 'MUTE';
    volume.classList.add('is-up');
    clearTimeout(hush);
    hush = window.setTimeout(() => volume.classList.remove('is-up'), 1400);
  });
  fader(faders[1], 'Light', () => light, v => { light = v; paintLook(); });

  let rolling: Animation | null = null;
  function paintRoll(): void {
    rolling?.cancel();
    rolling = null;
    roller.querySelector('use')?.remove();
    roller.removeAttribute('transform');
    if (!keys.roll) return;
    // The same picture again above, with the black bar between two frames.
    const step = SCREEN.h + 34;
    roller.append(svgEl('use', { href: `#${id}s`, y: -step }));
    if (calm) roller.setAttribute('transform', `translate(0 ${step * 0.4})`);
    else rolling = roller.animate([{ transform: 'translate(0, 0)' }, { transform: `translate(0, ${step}px)` }], { duration: 1500, iterations: Infinity });
  }
  const names = ['Black and white', 'Wrong colours', 'Rolling picture', 'Power'];
  for (const [i, node] of [...svg.querySelectorAll<SVGGElement>('.tv-key')].entries()) {
    node.setAttribute('role', 'button');
    node.setAttribute('tabindex', '0');
    node.setAttribute('aria-label', names[i]);
    const which = (['grey', 'wrong', 'roll'] as const)[i];
    if (which) node.setAttribute('aria-pressed', 'false');
    const act = () => {
      if (!which) { power(); return; }
      keys[which] = !keys[which];
      node.classList.toggle('is-in', keys[which]);
      node.setAttribute('aria-pressed', String(keys[which]));
      if (which === 'roll') paintRoll(); else paintLook();
    };
    node.addEventListener('click', act, { signal });
    byKey(node, key => { if (key !== 'Enter' && key !== ' ') return false; act(); return true; });
  }

  const glass = get('.tv-glass');
  hold(glass, p => {
    if (!tvIsOn()) return () => {};
    Object.assign(press, { x: p.x, y: p.y, on: true });
    wake();
    return q => { press.x = clamp(q.x, SCREEN.x, SCREEN.x + SCREEN.w); press.y = clamp(q.y, SCREEN.y, SCREEN.y + SCREEN.h); wake(); };
  }, () => { press.on = false; wake(); });

  /** The channel `by` from here, round the ends; from between two, the one on that side. */
  function step(by: number): void {
    const next = Number.isInteger(at) ? at + by : by > 0 ? Math.ceil(at) : Math.floor(at);
    go((next + CHANNELS.length) % CHANNELS.length);
  }

  function go(to: number): void {
    sweep = null;
    tune(to);
    rest();
    if (calm || !tvIsOn()) return;
    zap = 0.14;
    paintTune();
  }

  paintLook();
  paintGame();
  paintTune();
  return {
    channel: () => last, go,
    busy: () => held > 0, wake,
    stop() { life.abort(); cancelAnimationFrame(raf); clearTimeout(nap); clearTimeout(hush); rolling?.cancel(); },
  };
}

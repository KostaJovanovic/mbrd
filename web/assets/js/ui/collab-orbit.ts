// The people round the title card in the Collaborate box: each on a ring at a speed of
// their own, in front of and behind each other. Over the card they all glide to even
// places. Over somebody only they stop, and a small card says what can be done.

import { board } from '../state.ts';
import { animMs, el, icon, markClosed, reducedMotion } from '../util.ts';
import { letterOf } from '../live/protocol.ts';
import type { Person } from '../live/protocol.ts';
import { circle } from './menu.ts';

/** One thing to press in the box. */
export type Act = { label: string, icon: string, action: (btn: HTMLElement) => void };

/** Each ring: half its width and height as shares of the even one's, and its lean. */
const RINGS = [[1.05, 0.71, -0.38], [1.03, 0.77, 0.34], [1.06, 0.65, -0.04]] as const;
/** Turns of each place on the rings, in radians a second. */
const SPEED = [0.17, -0.22, 0.28, 0.12, -0.15, 0.2, 0.24, -0.3];
/** The golden angle: however many they are, they start apart. */
const APART = 2.4;
/** Half the width and height somebody takes, name and all. */
const HALF_W = 35, HALF_H = 36;
/** The pointer may cross from somebody to their card for this long, in seconds. */
const GRACE = 0.3;
const GLIDE = 0.14;
const NS = 'http://www.w3.org/2000/svg';

type One = { p: Person, el: HTMLButtonElement, tag: HTMLElement, seat: number, clock: number, calm: number, at: [number, number], to: [number, number] };

/** `can`: what whoever is looking may do about somebody. */
export function startOrbit(stage: HTMLElement, can: (p: Person) => Act[]) {
  const all = new Map<string, One>();
  const rings = document.createElementNS(NS, 'svg'), title = document.createElement('div'), name = document.createElement('b'), who = document.createElement('div');
  rings.setAttribute('class', 'orbit-rings');
  rings.setAttribute('aria-hidden', 'true');
  title.className = 'orbit-title';
  title.append(name);
  who.className = 'orbit-who';
  stage.replaceChildren(rings, title, who);
  // Left on when the box was closed with somebody picked.
  stage.classList.remove('has-on');

  let w = 0, h = 0, small = false, even: [number, number] = [0, 0];
  let spread = false, mix = 0, on: string | null = null, leaving = 0, touch = false, acts: Act[] = [], said = '';
  /** Nothing moves at Light or under reduced motion: everybody stands in their even place. */
  const fixed = !animMs() || reducedMotion();

  const orbitAt = (o: One) => {
    const [rx, ry, lean] = RINGS[o.seat % RINGS.length], a = 0.5 + o.seat * APART + o.clock, by = small ? 0.1 : 0.2;
    const x = Math.cos(a) * rx * even[0], y = Math.sin(a) * ry * even[1], z = Math.sin(a);
    return { x: x * Math.cos(lean) - y * Math.sin(lean), y: x * Math.sin(lean) + y * Math.cos(lean), s: 1.06 - by + z * by, z: Math.round(z * 6) + (z > 0 ? 10 : 7) };
  };

  /** In the order they are round the card now, turned to where that moves them the least. */
  const settle = (jump: boolean) => {
    const order = [...all.values()].map(o => { const { x, y } = orbitAt(o); return { o, a: Math.atan2(y / even[1], x / even[0]) }; }).sort((p, q) => p.a - q.a);
    const gap = Math.PI * 2 / order.length, off = order.map(({ a }, k) => a - k * gap);
    const turn = Math.atan2(off.reduce((s, a) => s + Math.sin(a), 0), off.reduce((s, a) => s + Math.cos(a), 0));
    order.forEach(({ o }, k) => {
      o.to = [Math.cos(turn + k * gap) * even[0], Math.sin(turn + k * gap) * even[1]];
      if (jump) o.at = [...o.to];
    });
  };
  const open = (yes: boolean) => { if (yes && !spread) settle(mix < 0.05); spread = yes; };

  const fill = () => {
    const o = on === null ? undefined : all.get(on);
    acts = o ? can(o.p) : [];
    const now = o && acts.length ? JSON.stringify([on, o.p.where, acts]) : '';
    who.classList.toggle('is-on', !!now);
    // The old words stay while it fades.
    if (!now || now === said) return;
    said = now;
    const held = [...who.querySelectorAll('button')].findIndex(b => b === document.activeElement);
    const where = document.createElement('p');
    where.textContent = o!.p.where;
    where.hidden = !o!.p.where;
    who.setAttribute('role', 'group');
    who.setAttribute('aria-label', o!.p.name);
    who.replaceChildren(where, ...acts.map((act, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.append(icon(act.icon), act.label);
      btn.addEventListener('click', () => acts[i]?.action(btn));
      return btn;
    }));
    if (held >= 0) who.querySelectorAll('button')[held]?.focus({ preventScroll: true });
  };
  const pick = (id: string | null) => {
    leaving = 0;
    if (id === on) return;
    on = id;
    stage.classList.toggle('has-on', on !== null);
    for (const [one, o] of all) o.el.classList.toggle('is-on', one === on);
    if (on === null) said = '';
    fill();
  };

  const place = () => {
    for (const [id, o] of all) {
      const { x, y, s, z } = orbitAt(o), full = Math.max(mix, o.calm);
      const px = w / 2 + x + (o.at[0] - x) * mix, py = h / 2 + y + (o.at[1] - y) * mix;
      o.el.style.transform = `translate(${px}px, ${py}px) translate(-50%, -50%) scale(${s + (1 - s) * full})`;
      o.el.style.zIndex = String(id === on ? 18 : spread ? 17 : z);
      if (id !== on || !acts.length) continue;
      // From them towards the middle, only as far as clears them: over the title card, where
      // nobody is when they are spread out. A narrow ring has room only in the very middle.
      const cw = who.offsetWidth, ch = who.offsetHeight, dx = px - w / 2, dy = py - h / 2;
      const k = (1 - Math.min((cw / 2 + HALF_W) / Math.abs(dx || 1), (ch / 2 + HALF_H) / Math.abs(dy || 1))) * (small ? 1 - mix : 1);
      const inside = (v: number, most: number) => Math.round(Math.max(0, Math.min(most, v)));
      // And there, a little up or down when that covers less of them.
      const over = (up: number) => [...all.values()].reduce((sum, { to }) => sum + Math.max(0, cw / 2 + 24 - Math.abs(to[0])) * Math.max(0, ch / 2 + HALF_H - Math.abs(to[1] - up)), 0);
      const up = small ? mix * [0, -8, 8, -16, 16, -24, 24, -32, 32].reduce((best, v) => over(v) < over(best) ? v : best) : 0;
      who.style.transform = `translate(${inside(w / 2 + dx * k - cw / 2, w - cw)}px, ${inside(h / 2 + dy * k + up - ch / 2, h - ch)}px)`;
    }
    stage.style.setProperty('--even', String(mix));
  };
  const step = (dt: number) => {
    const near = fixed ? 1 : 1 - Math.exp(-dt / GLIDE);
    if (fixed && !spread) open(true);
    for (const [id, o] of all) {
      if (!spread && id !== on) o.clock += dt * SPEED[o.seat % SPEED.length];
      o.calm += (Number(id === on) - o.calm) * near;
      for (const i of [0, 1]) o.at[i] += (o.to[i] - o.at[i]) * near;
    }
    mix += (Number(spread) - mix) * near;
    // A button changed under a still pointer is told as the pointer leaving, so ask again.
    if (leaving && (leaving -= dt) <= 0) { leaving = 0; if (!stage.querySelector('.orbit-who:hover, .orbit-one.is-on:hover')) pick(null); }
    place();
  };

  const draw = () => {
    rings.setAttribute('viewBox', `0 0 ${w} ${h}`);
    const ellipse = (rx: number, ry: number, lean: number) => {
      const e = document.createElementNS(NS, 'ellipse');
      for (const [k, v] of Object.entries({ cx: w / 2, cy: h / 2, rx, ry, transform: `rotate(${lean * 180 / Math.PI} ${w / 2} ${h / 2})` })) e.setAttribute(k, String(v));
      return e;
    };
    const group = document.createElementNS(NS, 'g');
    group.append(...RINGS.slice(0, all.size).map(([rx, ry, lean]) => ellipse(rx * even[0], ry * even[1], lean)));
    rings.replaceChildren(group, ellipse(...even, 0));
  };
  const measure = () => {
    if (!stage.clientWidth || (w === stage.clientWidth && h === stage.clientHeight)) return;
    w = stage.clientWidth;
    h = stage.clientHeight;
    small = w < 400;
    even = [Math.min(168, w / 2 - HALF_W), h / 2 - HALF_H - 3];
    settle(true);
    draw();
    place();
  };
  const sized = new ResizeObserver(measure);

  const life = new AbortController(), { signal } = life;
  const mouse = (e: PointerEvent) => e.pointerType === 'mouse';
  stage.addEventListener('pointerdown', e => { touch = !mouse(e); }, { signal, capture: true });
  title.addEventListener('pointerenter', e => { if (mouse(e)) open(true); }, { signal });
  stage.addEventListener('pointerleave', e => { if (mouse(e)) { open(false); leaving = GRACE; } }, { signal });
  who.addEventListener('pointerenter', () => { leaving = 0; }, { signal });
  who.addEventListener('pointerleave', e => { if (mouse(e)) leaving = GRACE; }, { signal });
  stage.addEventListener('click', e => {
    // By the path: a button of the card may be gone by now, replaced by what it did.
    if (!touch || !(e.target instanceof Node) || e.composedPath().includes(who)) return;
    if (title.contains(e.target)) { open(!spread); pick(null); } else if (![...all.values()].some(o => o.el.contains(e.target as Node))) pick(null);
  }, { signal });
  // Out of the small card, not out of the box.
  who.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || on === null) return;
    e.preventDefault();
    e.stopPropagation();
    markClosed(e);
    all.get(on)?.el.focus({ preventScroll: true });
  }, { signal });
  stage.addEventListener('focusout', e => { if (!touch && !(e.relatedTarget instanceof Node && stage.contains(e.relatedTarget))) leaving = GRACE; }, { signal });

  const join = (p: Person): One => {
    const btn = document.createElement('button'), tag = document.createElement('span'), taken = new Set([...all.values()].map(o => o.seat));
    btn.type = 'button';
    btn.className = 'orbit-one';
    btn.style.setProperty('--live', p.color);
    tag.className = 'orbit-tag';
    btn.append(circle(p), tag);
    btn.addEventListener('pointerenter', e => { if (mouse(e)) pick(p.id); });
    btn.addEventListener('pointerleave', e => { if (mouse(e)) leaving = GRACE; });
    btn.addEventListener('focus', () => { if (btn.matches(':focus-visible')) pick(p.id); });
    btn.addEventListener('click', e => {
      if (touch && e.detail) { pick(on === p.id ? null : p.id); return; }
      // The keyboard: into the card.
      if (!e.detail) { pick(p.id); who.querySelector('button')?.focus({ preventScroll: true }); }
    });
    let seat = 0;
    while (taken.has(seat)) seat++;
    return { p, el: btn, tag, seat, clock: 0, calm: 0, at: [0, 0], to: [0, 0] };
  };

  let frame = 0, last = 0;
  const tick = (now: number) => {
    step(last ? Math.min(50, now - last) / 1000 : 0);
    last = now;
    frame = requestAnimationFrame(tick);
  };

  return {
    paint(people: readonly Person[]) {
      // As the board's own title is set (ui/mobile-header.ts).
      const own = el('mobile-board-title')?.style;
      name.textContent = board.title || 'Untitled board';
      if (own) for (const key of ['fontFamily', 'fontWeight', 'fontStyle', 'fontVariationSettings'] as const) name.style[key] = own[key];
      const here = new Set(people.map(p => p.id)), before = all.size;
      let changed = false;
      for (const [id, o] of all) {
        if (here.has(id)) continue;
        all.delete(id);
        changed = true;
        if (on === id) pick(null);
        o.el.inert = true;
        o.el.classList.add('is-going');
        setTimeout(() => o.el.remove(), animMs('--dur-fast'));
      }
      for (const p of people) {
        let o = all.get(p.id);
        if (!o) { all.set(p.id, o = join(p)); who.before(o.el); changed = true; }
        o.p = p;
        o.tag.replaceChildren(...(p.role === 'look' ? [icon('i-eye')] : []), p.name);
        const face = o.el.querySelector('.live-face');
        if (face) face.textContent = letterOf(p.name);
        o.el.setAttribute('aria-label', [p.name, p.role === 'host' ? 'host' : p.role === 'look' ? 'viewer' : 'editor', p.where].filter(Boolean).join(', '));
      }
      if (changed && w) {
        settle(!before);
        draw();
        // Whoever has just come has nowhere to glide from.
        for (const o of all.values()) if (!o.at[0] && !o.at[1]) o.at = [...o.to];
      }
      fill();
      place();
    },
    /** The box is on screen. */
    start() { measure(); sized.observe(stage); frame = requestAnimationFrame(tick); },
    stop() { cancelAnimationFrame(frame); sized.disconnect(); life.abort(); stage.replaceChildren(); },
  };
}

// Everybody else's pointer, over the board and under the controls, and this
// device's own on its way to them. Places are in board coordinates, so a pointer
// stays on its card while the board is moved. Picks are rings of canvas/items.ts.

import { setTheirs } from '../canvas/items.ts';
import { nearer } from '../live/glide.ts';
import { reducedMotion, travelMs } from '../canvas/viewport.ts';
import type { Viewport } from '../canvas/viewport.ts';
import type { Person, Pointer } from '../live/protocol.ts';

/** `seen`: where they are on this board, their pointer or the middle of what they see. */
type Mark = { el: HTMLElement, name: HTMLElement, x: number, y: number, to: Pointer, color: string, seen: { x: number, y: number } | null };

/** Outlines drawn for one person; past it they have picked "a lot". */
const MOST_PICKED = 60;
const SEND_MS = 40, LOOK_MS = 250;
/** Somebody in another board says where they are within this, or is not gone to. */
const FIND_MS = 4000;

export function initPointers(vp: Viewport) {
  const marks = new Map<string, Mark>();
  const layer = document.createElement('div');
  layer.id = 'live-marks';
  layer.setAttribute('aria-hidden', 'true');
  let frame = 0, last = 0;

  const draw = (now: number) => {
    frame = 0;
    const k = reducedMotion() ? 1 : nearer(Math.min(100, Math.max(1, now - last)));
    last = now;
    let moving = false;
    for (const m of marks.values()) {
      m.x += (m.to.x - m.x) * k;
      m.y += (m.to.y - m.y) * k;
      if (Math.hypot(m.to.x - m.x, m.to.y - m.y) * vp.zoom > 0.3) moving = true; else { m.x = m.to.x; m.y = m.to.y; }
      const at = vp.toScreen(m.x, m.y);
      m.el.style.transform = `translate(${at.x}px, ${at.y}px)`;
    }
    if (moving) wake();
  };
  const wake = () => {
    if (!marks.size) return;
    if (!frame) { if (performance.now() - last > 100) last = performance.now() - 16; frame = requestAnimationFrame(draw); }
  };
  vp.onChange(wake);

  const cursor = () => {
    const el = document.createElement('div');
    el.className = 'live-pointer is-off';
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
    svg.setAttribute('viewBox', '0 0 20 20');
    path.setAttribute('d', 'M2 2v18l5.4-5.4h7.2z');
    svg.append(path);
    const finger = document.createElement('i'), name = document.createElement('b');
    el.append(svg, finger, name);
    return { el, name };
  };

  let finding = '', gaveUp = 0;
  const go = (at: { x: number, y: number }) => { finding = ''; vp.centreOn(at, travelMs()); };

  return {
    /** Bring the board to where somebody is on it: now, or once they have said. */
    find(id: string) {
      const seen = marks.get(id)?.seen;
      if (seen) { go(seen); return; }
      finding = id;
      clearTimeout(gaveUp);
      gaveUp = window.setTimeout(() => { finding = ''; }, FIND_MS);
    },
    /** Everybody on the board but whoever is looking at this screen. */
    people(list: Person[], me: string) {
      const here = new Set(list.map(p => p.id)), mine = list.find(p => p.id === me)?.at;
      here.delete(me);
      for (const [id, m] of marks) if (!here.has(id)) { m.el.remove(); setTheirs(id, '', []); marks.delete(id); }
      for (const p of list) {
        if (p.id === me) continue;
        let m = marks.get(p.id);
        if (!m) {
          m = { ...cursor(), x: 0, y: 0, to: { who: p.id, x: 0, y: 0, touch: false, on: false }, color: p.color, seen: null };
          marks.set(p.id, m);
          layer.append(m.el);
        }
        m.name.textContent = p.name;
        m.el.style.setProperty('--live', p.color);
        // In another board of the file: nothing of theirs is on this one.
        if (p.at !== mine) { m.seen = null; m.to.on = false; m.el.classList.add('is-off'); setTheirs(p.id, '', []); }
      }
      if (marks.size && !layer.isConnected) vp.el.append(layer);
      if (!marks.size) layer.remove();
    },
    at(p: Pointer) {
      const m = marks.get(p.who);
      if (!m) return;
      m.seen = { x: p.x, y: p.y };
      if (finding === p.who) go(m.seen);
      // Out of sight it is not followed: it comes back where it is now.
      if (!m.to.on || !p.on) { if (p.on) { m.x = p.x; m.y = p.y; } }
      m.to = p.on ? p : { ...m.to, on: false };
      m.el.classList.toggle('is-off', !p.on);
      m.el.classList.toggle('is-finger', p.touch);
      wake();
    },
    picked(who: string, ids: string[]) {
      const m = marks.get(who);
      if (m) setTheirs(who, m.color, ids.slice(0, MOST_PICKED));
    },
  };
}

/** Tell `send` where this device's pointer is on the board, and the middle of what it shows
 *  while there is none. `again` is for somebody who has only just come. */
export function sendPointer(vp: Viewport, send: (x: number, y: number, touch: boolean, on: boolean) => void): { stop: () => void, again: () => void } {
  const life = new AbortController(), { signal } = life;
  let at: { x: number, y: number, touch: boolean } | null = null, timer = 0;
  const say = () => {
    timer = 0;
    if (!at) return;
    const p = vp.toWorld(at.x, at.y);
    send(p.x, p.y, at.touch, true);
  };
  const soon = () => { timer ||= window.setTimeout(say, SEND_MS); };
  let looking = 0;
  const again = () => {
    clearTimeout(looking);
    looking = window.setTimeout(() => {
      if (at) { say(); return; }
      const mid = vp.centreWorld();
      send(mid.x, mid.y, false, false);
    }, LOOK_MS);
  };
  const off = () => {
    if (!at) return;
    const p = vp.toWorld(at.x, at.y), { touch } = at;
    at = null;
    clearTimeout(timer);
    timer = 0;
    send(p.x, p.y, touch, false);
  };
  const on = (e: PointerEvent) => {
    // A second finger is a pinch, which moves the board and points at nothing.
    if (e.pointerType === 'touch' && !e.isPrimary) return;
    at = { x: e.clientX, y: e.clientY, touch: e.pointerType === 'touch' };
    soon();
  };
  vp.el.addEventListener('pointerdown', on, { signal, passive: true, capture: true });
  vp.el.addEventListener('pointermove', on, { signal, passive: true, capture: true });
  for (const type of ['pointerup', 'pointercancel'] as const) {
    addEventListener(type, e => { if (e.pointerType === 'touch' && e.isPrimary) off(); }, { signal, passive: true, capture: true });
  }
  vp.el.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch') off(); }, { signal, passive: true });
  addEventListener('blur', off, { signal });
  // The board moved under a pointer that did not.
  const quiet = vp.onChange(() => { if (at) soon(); else again(); });
  again();
  return { again, stop() { life.abort(); quiet(); clearTimeout(timer); clearTimeout(looking); } };
}

// The TV drawn: a grey portable, in SVG, the same on the board,
// in the Feed and in its own box (ui/tv.ts). Which channel is on is kept here;
// whether it is on at all is tv.ts's.

import { quality } from '../quality.ts';
import { CHANNELS, tvIsOn } from '../tv.ts';
import { reducedMotion, svgEl, uid } from '../util.ts';

/** The drawing's own size: four tiles by three, as the card is. */
export const TV_BOX = { w: 440, h: 330 };

type Attrs = Record<string, string | number>;

// Any of them to begin with; from there they go round in order.
let channel = Math.floor(Math.random() * CHANNELS.length);
export const tvChannel = () => channel;

/** Change channel, round the ends, on every TV in the page. */
export function setTvChannel(to: number): void {
  channel = (to + CHANNELS.length) % CHANNELS.length;
  paintTvs();
}

const rect = (x: number, y: number, width: number, height: number, rx: number, fill: string, more: Attrs = {}) =>
  svgEl('rect', { x, y, width, height, rx, fill, ...more });
const circle = (cx: number, cy: number, r: number, fill: string) => svgEl('circle', { cx, cy, r, fill });
const words = (x: number, y: number, text: string, size: number, fill: string, anchor = 'middle') => {
  const t = svgEl('text', { x, y, 'font-size': size, fill, 'text-anchor': anchor });
  t.textContent = text;
  return t;
};

/** A rounded box whose sides bow out by `b`: the tube's outline. */
const bulge = (x: number, y: number, w: number, h: number, b: number, r: number) =>
  `M${x + r} ${y}Q${x + w / 2} ${y - b} ${x + w - r} ${y}Q${x + w} ${y} ${x + w} ${y + r}`
  + `Q${x + w + b} ${y + h / 2} ${x + w} ${y + h - r}Q${x + w} ${y + h} ${x + w - r} ${y + h}`
  + `Q${x + w / 2} ${y + h + b} ${x + r} ${y + h}Q${x} ${y + h} ${x} ${y + h - r}Q${x - b} ${y + h / 2} ${x} ${y + r}Q${x} ${y} ${x + r} ${y}Z`;

export const SCREEN = { x: 23, y: 23, w: 344, h: 258 };
/** The screen and a little past it, which the tube's outline cuts. */
const OVER = { x: SCREEN.x - 10, y: SCREEN.y - 10, width: SCREEN.w + 20, height: SCREEN.h + 20 };

/** Where a channel is on the dial under the screen, as a station is on a radio's. */
export const dialX = (i: number) => 44 + i * 296 / (CHANNELS.length - 1);
export const dialAt = (x: number) => (x - 44) * (CHANNELS.length - 1) / 296;

/** What a TV shows that is being tuned by hand (ui/tv-play.ts): the place on the
 *  dial, the picture and the number on it. */
export type Tuned = { at: number, picture: string, number: string };
const tuned = new WeakMap<SVGSVGElement, Tuned>();
export function tuneTv(svg: SVGSVGElement, to: Tuned): void {
  tuned.set(svg, to);
  paint(svg);
}

/** One channel on the dial: its long tick and its number. */
function dialMark(i: number): SVGGElement {
  const g = svgEl('g', { class: 'tv-line' });
  g.append(svgEl('path', { d: `M${dialX(i)} 299v10`, stroke: 'currentColor', 'stroke-width': 1.2 }), words(dialX(i) + 7, 314, String(i + 1), 10, 'currentColor'));
  return g;
}

/** The two sliders, sound and light: where the middle of a cap goes from and to. */
export const FADER = { top: 164, length: 42 };
/** Where they stand until somebody moves them, 0 to 1. */
export const SET = [0.06, 0.65];
export const slide = (fader: Element, to: number) =>
  fader.querySelector('.tv-slide')!.setAttribute('transform', `translate(0 ${FADER.top + (1 - to) * FADER.length})`);

/** A TV, showing what is on. paintTvs() keeps it right from then on. */
export function buildTv(): SVGSVGElement {
  const id = uid('tv');
  const svg = svgEl('svg', { class: 'tv', viewBox: `0 0 ${TV_BOX.w} ${TV_BOX.h}`, role: 'img' });

  const defs = svgEl('defs');
  const clip = svgEl('clipPath', { id: `${id}c` });
  clip.append(svgEl('path', { d: bulge(SCREEN.x, SCREEN.y, SCREEN.w, SCREEN.h, 6, 20) }));
  const lines = svgEl('pattern', { id: `${id}l`, width: 4, height: 4, patternUnits: 'userSpaceOnUse' });
  lines.append(svgEl('rect', { width: 4, height: 1.6, fill: '#000', opacity: 0.26 }));
  const dots = svgEl('pattern', { id: `${id}d`, x: 390, y: 11, width: 5, height: 5, patternUnits: 'userSpaceOnUse' });
  dots.append(circle(2.5, 2.5, 1.35, '#6f7476'));
  const edge = svgEl('radialGradient', { id: `${id}v`, r: 0.72 });
  edge.append(svgEl('stop', { offset: 0.62, 'stop-opacity': 0 }), svgEl('stop', { offset: 1, 'stop-opacity': 0.62 }));
  defs.append(clip, lines, dots, edge);

  svg.append(defs,
    // The case and the dark surround of the tube.
    rect(0, 0, 440, 330, 7, '#8f9394'), rect(0, 0, 440, 326, 7, '#c9cccd'), rect(3, 3, 434, 320, 5, 'none', { stroke: '#e8eaea' }),
    rect(10, 10, 370, 284, 22, '#17191a'), rect(13.5, 13.5, 363, 277, 19, 'none', { stroke: '#54585a', 'stroke-width': 1.5 }),
    svgEl('path', { d: bulge(SCREEN.x - 7, SCREEN.y - 7, SCREEN.w + 14, SCREEN.h + 14, 6, 25), fill: '#0b0c0d' }));

  const glass = svgEl('g', { class: 'tv-glass', 'clip-path': `url(#${id}c)` });
  const on = svgEl('g', { class: 'tv-pic' });
  // The clip, and the still tv.css shows for it on a board zoomed far out.
  on.append(...['tv-clip', 'tv-still'].map(c => svgEl('image', { class: c, ...OVER, preserveAspectRatio: 'xMidYMid slice' })),
    svgEl('text', { class: 'tv-number', x: SCREEN.x + SCREEN.w - 20, y: SCREEN.y + 34, 'text-anchor': 'end' }), svgEl('rect', { ...OVER, fill: `url(#${id}l)` }));
  glass.append(svgEl('rect', { ...OVER, fill: '#1b211f' }), on, svgEl('rect', { ...OVER, fill: `url(#${id}v)` }),
    svgEl('path', { d: `M${OVER.x} ${OVER.y}H183L94 291H${OVER.x}Z`, fill: '#fff', opacity: 0.05 }));

  // The loudspeaker, the dial with its needle, the sliders and the buttons.
  let ticks = '';
  for (let i = -3; i <= CHANNELS.length * 10 - 7; i++) ticks += `M${dialX(i / 10)} 299v5`;
  const strip = svgEl('g', { class: 'tv-strip' }), dial = svgEl('g', { class: 'tv-dial', 'data-x': 410, 'data-y': 299 });
  strip.append(rect(10, 299, 370, 20, 3, '#17191a'),
    svgEl('path', { d: ticks, stroke: '#6f7476', 'stroke-width': 0.9 }), ...CHANNELS.map((_, i) => dialMark(i)),
    svgEl('path', { class: 'tv-needle', stroke: '#e2401f', 'stroke-width': 2 }));
  // The knob that tunes it, turned to the channel.
  dial.append(circle(410, 300.5, 19.5, '#8f9394'), circle(410, 299, 19.5, '#f3f4f3'), svgEl('path', { class: 'tv-tuner', d: 'M410 292v-10', stroke: '#e2401f', 'stroke-width': 2.5 }));
  svg.append(glass, rect(390, 11, 40, 130, 0, `url(#${id}d)`), strip, dial);
  for (const [i, name] of ['sound', 'light'].entries()) {
    const x = 400 + i * 20, fader = svgEl('g', { class: 'tv-fader' }), cap = svgEl('g', { class: 'tv-slide' });
    let marks = '';
    for (let k = 0; k <= 4; k++) marks += `M${x - 6} ${FADER.top + k * FADER.length / 4}h12`;
    cap.append(rect(x - 7, -3.5, 14, 9, 2, '#8f9394'), rect(x - 7, -4.5, 14, 9, 2, '#33363a'), svgEl('path', { d: `M${x - 7} 0h14`, stroke: '#eeefee', 'stroke-width': 1.5 }));
    fader.append(svgEl('path', { d: marks, stroke: '#8f9394', 'stroke-width': 0.9 }), rect(x - 1.5, FADER.top - 5, 3, FADER.length + 10, 1.5, '#17191a'), cap);
    slide(fader, SET[i]);
    svg.append(words(x, 152, name, 6.4, '#4a4d4e'), fader);
  }
  for (let i = 0; i < 4; i++) {
    const x = 400 + i % 2 * 20, y = 230 + (i >> 1) * 19, cap = circle(x, y, 7.5, '#f3f4f3'), key = svgEl('g', { class: 'tv-key' });
    cap.setAttribute('class', i === 3 ? 'tv-cap tv-light' : 'tv-cap');
    key.append(circle(x, y + 1, 7.5, '#8f9394'), cap);
    svg.append(key);
  }
  svg.append(words(410, 271, '', 8, '#4a4d4e'));
  svg.lastElementChild!.setAttribute('class', 'tv-word');
  paint(svg);
  return svg;
}

const NUMBER_MS = 3000;
const hiding = new WeakMap<SVGTextElement, ReturnType<typeof setTimeout>>();
/** The channel's number, up for a moment when it changes or the TV comes on. */
function showNumber(node: SVGTextElement, number: string): void {
  if (node.dataset.now === number) return;
  node.dataset.now = node.textContent = number;
  clearTimeout(hiding.get(node));
  if (number) hiding.set(node, setTimeout(() => { node.textContent = ''; }, NUMBER_MS));
}

/** Only what differs: the same value written again still redraws the TV. */
export const put = (node: Element, name: string, value: string) => { if (node.getAttribute(name) !== value) node.setAttribute(name, value); };
export const say = (node: Element, text: string) => { if (node.textContent !== text) node.textContent = text; };

/** Put what is on, or that nothing is, on one TV. */
function paint(svg: SVGSVGElement): void {
  const on = tvIsOn(), now = CHANNELS[channel];
  const { at, picture, number } = tuned.get(svg) ?? { at: channel, picture: now.picture, number: String(channel + 1) };
  svg.classList.toggle('is-on', on);
  put(svg, 'aria-label', on ? `TV, channel ${channel + 1}: ${now.name}` : 'TV, turned off');
  // Asked for only when it is on, so a dark TV loads nothing. A still where
  // nothing else moves, as a GIF on Light.
  const kind = quality.motion && !reducedMotion() ? 'avif' : 'webp';
  if (on && picture) {
    put(svg.querySelector('.tv-clip')!, 'href', `assets/img/tv/${picture}.${kind}`);
    put(svg.querySelector('.tv-still')!, 'href', `assets/img/tv/${picture}.webp`);
  }
  showNumber(svg.querySelector<SVGTextElement>('.tv-number')!, on ? number : '');
  put(svg.querySelector('.tv-needle')!, 'd', `M${dialX(at)} 299v20`);
  put(svg.querySelector('.tv-tuner')!, 'transform', `rotate(${at * 60 - 120} 410 299)`);
  say(svg.querySelector('.tv-word')!, on ? 'on' : 'off');
  for (const [i, line] of [...svg.querySelectorAll('.tv-line')].entries()) line.classList.toggle('is-lit', on && String(i + 1) === number);
}

/** Every TV in the page: the card, its Feed tile and the one in the box. */
export function paintTvs(): void {
  for (const svg of document.querySelectorAll<SVGSVGElement>('svg.tv')) paint(svg);
}

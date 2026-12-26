// The TV drawn: a grey portable, in SVG, the same on the board,
// in the Feed and in its own box (ui/tv.ts). Which channel is on is kept here;
// whether it is on at all is tv.ts's.

import { quality } from '../quality.ts';
import { CHANNELS, tvIsOn } from '../tv.ts';
import { reducedMotion, svgEl, uid } from '../util.ts';

/** The drawing's own size: four tiles by three, as the card is. */
export const TV_BOX = { w: 440, h: 330 };

type Attrs = Record<string, string | number>;

let channel = 0;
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

const SCREEN = { x: 23, y: 23, w: 300, h: 228 };
/** The screen and a little past it, which the tube's outline cuts. */
const OVER = { x: SCREEN.x - 10, y: SCREEN.y - 10, width: SCREEN.w + 20, height: SCREEN.h + 20 };
const LINE_TOP = 27, LINE_GAP = 19;

/** One line of the channel scale: its number, rule and ticks. */
function scaleLine(i: number): SVGGElement {
  const y = LINE_TOP + i * LINE_GAP;
  const g = svgEl('g', { class: 'tv-line' });
  let d = `M364 ${y}H420`;
  for (let j = 0; j < 12; j++) d += `M${364 + j * 5.05} ${y}v${(j + i * 2) % 4 ? -3 : -6}`;
  // Five lines are drawn whatever there is to watch, and only the channels are numbered.
  if (i < CHANNELS.length) g.append(words(355, y + 3, String(i + 1), 8, 'currentColor'));
  g.append(svgEl('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': 0.9 }));
  return g;
}

/** A TV, showing what is on. paintTvs() keeps it right from then on. */
export function buildTv(): SVGSVGElement {
  const id = uid('tv');
  const svg = svgEl('svg', { class: 'tv', viewBox: `0 0 ${TV_BOX.w} ${TV_BOX.h}`, role: 'img' });

  const defs = svgEl('defs');
  const clip = svgEl('clipPath', { id: `${id}c` });
  clip.append(svgEl('path', { d: bulge(SCREEN.x, SCREEN.y, SCREEN.w, SCREEN.h, 6, 20) }));
  const lines = svgEl('pattern', { id: `${id}l`, width: 4, height: 4, patternUnits: 'userSpaceOnUse' });
  lines.append(svgEl('rect', { width: 4, height: 1.6, fill: '#000', opacity: 0.26 }));
  const dots = svgEl('pattern', { id: `${id}d`, x: 11, y: 274, width: 5, height: 5, patternUnits: 'userSpaceOnUse' });
  dots.append(circle(2.5, 2.5, 1.35, '#6f7476'));
  const edge = svgEl('radialGradient', { id: `${id}v`, r: 0.72 });
  edge.append(svgEl('stop', { offset: 0.62, 'stop-opacity': 0 }), svgEl('stop', { offset: 1, 'stop-opacity': 0.62 }));
  defs.append(clip, lines, dots, edge);

  svg.append(defs,
    // The case and the dark surround of the tube.
    rect(0, 0, 440, 330, 7, '#8f9394'), rect(0, 0, 440, 326, 7, '#c9cccd'), rect(3, 3, 434, 320, 5, 'none', { stroke: '#e8eaea' }),
    rect(10, 10, 326, 254, 22, '#17191a'), rect(13.5, 13.5, 319, 247, 19, 'none', { stroke: '#54585a', 'stroke-width': 1.5 }),
    svgEl('path', { d: bulge(SCREEN.x - 7, SCREEN.y - 7, SCREEN.w + 14, SCREEN.h + 14, 6, 25), fill: '#0b0c0d' }));

  const glass = svgEl('g', { 'clip-path': `url(#${id}c)` });
  const on = svgEl('g', { class: 'tv-pic' });
  on.append(svgEl('image', { ...OVER, preserveAspectRatio: 'xMidYMid slice' }),
    svgEl('text', { class: 'tv-number', x: SCREEN.x + SCREEN.w - 20, y: SCREEN.y + 34, 'text-anchor': 'end' }), svgEl('rect', { ...OVER, fill: `url(#${id}l)` }));
  glass.append(svgEl('rect', { ...OVER, fill: '#1b211f' }), on, svgEl('rect', { ...OVER, fill: `url(#${id}v)` }),
    svgEl('path', { d: `M${OVER.x} ${OVER.y}H161L83 261H${OVER.x}Z`, fill: '#fff', opacity: 0.05 }));

  // The loudspeaker, the channel scale with its needle, and the knobs.
  svg.append(glass, rect(11, 274, 325, 35, 0, `url(#${id}d)`), rect(346, 10, 84, 144, 3, '#17191a'),
    ...[0, 1, 2, 3, 4].map(scaleLine), svgEl('path', { class: 'tv-needle', stroke: '#e2401f', 'stroke-width': 1.4 }),
    circle(368, 132, 14.5, '#eeefee'), circle(368, 132, 2, '#b4b6b5'), circle(408, 132, 14.5, '#eeefee'), circle(408, 132, 3.2, '#e2401f'));
  for (const [i, turn] of [-120, -30, 40].entries()) {
    const x = 360 + i * 28;
    svg.append(words(x, 176, ['sound', 'tone', 'light'][i], 7, '#4a4d4e'), circle(x, 193, 10, '#4e5254'), circle(x, 193, 7.5, '#33363a'),
      svgEl('path', { d: `M${x} 192v-7`, stroke: '#eeefee', 'stroke-width': 1.5, transform: `rotate(${turn} ${x} 193)` }),
      rect(x - 6, 217, 12, 18, 1.5, '#33363a'), rect(x - 4.5, i % 2 ? 227 : 218.5, 9, 7, 1, '#8f9394'));
  }
  for (let i = 0; i < 4; i++) {
    const x = 357 + i * 20.7, light = circle(x, 256, 7.5, '#f3f4f3');
    if (i === 3) light.setAttribute('class', 'tv-light');
    svg.append(circle(x, 257, 7.5, '#8f9394'), light);
  }
  svg.append(svgEl('path', { d: 'M346 277H430', stroke: '#8f9394' }),
    words(346, 295, `channels 1–${CHANNELS.length}`, 8, '#4a4d4e', 'start'), words(430, 295, '', 8, '#4a4d4e', 'end'));
  svg.lastElementChild!.setAttribute('class', 'tv-word');
  paint(svg);
  return svg;
}

/** Put what is on, or that nothing is, on one TV. */
function paint(svg: SVGSVGElement): void {
  const on = tvIsOn(), now = CHANNELS[channel];
  svg.classList.toggle('is-on', on);
  svg.setAttribute('aria-label', on ? `TV, channel ${channel + 1}: ${now.name}` : 'TV, turned off');
  // Asked for only when it is on, so a dark TV loads nothing. A still where
  // nothing else moves, as a GIF on Light.
  const kind = quality.motion && !reducedMotion() ? 'avif' : 'webp';
  if (on) svg.querySelector('image')!.setAttribute('href', `assets/img/tv/${now.picture}.${kind}`);
  svg.querySelector('.tv-number')!.textContent = String(channel + 1);
  svg.querySelector('.tv-needle')!.setAttribute('d', `M${376 + channel * 8} 19V109`);
  svg.querySelector('.tv-word')!.textContent = on ? 'on' : 'off';
  for (const [i, line] of [...svg.querySelectorAll('.tv-line')].entries()) line.classList.toggle('is-lit', on && i === channel);
}

/** Every TV in the page: the card, its Feed tile and the one in the box. */
export function paintTvs(): void {
  for (const svg of document.querySelectorAll<SVGSVGElement>('svg.tv')) paint(svg);
}

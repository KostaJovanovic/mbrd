// The TV drawn: a grey portable with a handle, in SVG, the same on the board,
// in the Feed and in its own box (ui/tv.ts). Which channel is on is kept here;
// whether it is on at all is tv.ts's.

import { quality } from '../quality.ts';
import { CHANNELS, tvIsOn } from '../tv.ts';
import { reducedMotion, svgEl, uid } from '../util.ts';

/** The drawing's own size. */
export const TV_BOX = { w: 446, h: 330 };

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

const SCREEN = { x: 31, y: 55, w: 254, h: 192 };
/** The screen and a little past it, which the tube's outline cuts. */
const OVER = { x: SCREEN.x - 10, y: SCREEN.y - 10, width: SCREEN.w + 20, height: SCREEN.h + 20 };
const LINE_TOP = 54, LINE_GAP = 27;

/** One line of the channel scale: its number, rule and ticks. */
function scaleLine(i: number): SVGGElement {
  const y = LINE_TOP + i * LINE_GAP;
  const g = svgEl('g', { class: 'tv-line' });
  let d = `M332 ${y}H388`;
  for (let j = 0; j < 12; j++) d += `M${332 + j * 5.1} ${y}v${(j + i * 2) % 4 ? -3 : -6}`;
  // Five lines are drawn whatever there is to watch, and only the channels are numbered.
  if (i < CHANNELS.length) g.append(words(323, y + 3, String(i + 1), 8, 'currentColor'));
  g.append(svgEl('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': 0.9 }));
  return g;
}

/** A TV, showing what is on. paintTvs() keeps it right from then on. */
export function buildTv(): SVGSVGElement {
  const id = uid('tv');
  // `none`: a hair taller than drawn, so the case fills its four tiles by three.
  const svg = svgEl('svg', { class: 'tv', viewBox: `0 0 ${TV_BOX.w} ${TV_BOX.h}`, role: 'img', preserveAspectRatio: 'none' });

  const defs = svgEl('defs');
  const clip = svgEl('clipPath', { id: `${id}c` });
  clip.append(svgEl('path', { d: bulge(SCREEN.x, SCREEN.y, SCREEN.w, SCREEN.h, 6, 20) }));
  const lines = svgEl('pattern', { id: `${id}l`, width: 4, height: 4, patternUnits: 'userSpaceOnUse' });
  lines.append(svgEl('rect', { width: 4, height: 1.6, fill: '#000', opacity: 0.26 }));
  const dots = svgEl('pattern', { id: `${id}d`, x: 15.5, y: 273.5, width: 5, height: 5, patternUnits: 'userSpaceOnUse' });
  dots.append(circle(2.5, 2.5, 1.35, '#6f7476'));
  const edge = svgEl('radialGradient', { id: `${id}v`, r: 0.72 });
  edge.append(svgEl('stop', { offset: 0.62, 'stop-opacity': 0 }), svgEl('stop', { offset: 1, 'stop-opacity': 0.62 }));
  defs.append(clip, lines, dots, edge);

  svg.append(defs,
    // The handle, the case and the dark surround of the tube.
    svgEl('path', { d: 'M70 26V8q0-6 6-6H370q6 0 6 6V26h-9V11H79V26z', fill: '#8f9394' }), rect(79, 2, 288, 9, 3, '#33363a'),
    rect(0, 24, 446, 306, 7, '#8f9394'), rect(0, 24, 446, 302, 7, '#c9cccd'), rect(3, 27, 440, 296, 5, 'none', { stroke: '#e8eaea' }),
    rect(14, 38, 288, 226, 22, '#17191a'), rect(17.5, 41.5, 281, 219, 19, 'none', { stroke: '#54585a', 'stroke-width': 1.5 }),
    svgEl('path', { d: bulge(SCREEN.x - 7, SCREEN.y - 7, SCREEN.w + 14, SCREEN.h + 14, 6, 25), fill: '#0b0c0d' }));

  const glass = svgEl('g', { 'clip-path': `url(#${id}c)` });
  const on = svgEl('g', { class: 'tv-pic' });
  on.append(svgEl('image', { ...OVER, preserveAspectRatio: 'xMidYMid slice' }),
    svgEl('text', { class: 'tv-number', x: SCREEN.x + SCREEN.w - 20, y: SCREEN.y + 34, 'text-anchor': 'end' }), svgEl('rect', { ...OVER, fill: `url(#${id}l)` }));
  glass.append(svgEl('rect', { ...OVER, fill: '#1b211f' }), on, svgEl('rect', { ...OVER, fill: `url(#${id}v)` }),
    svgEl('path', { d: `M${OVER.x} ${OVER.y}H148L82 257H${OVER.x}Z`, fill: '#fff', opacity: 0.05 }));

  // The loudspeaker, the channel scale with its needle, and the knobs.
  svg.append(glass, rect(15.5, 273.5, 285, 40, 0, `url(#${id}d)`), rect(314, 38, 118, 144, 3, '#17191a'),
    ...[0, 1, 2, 3, 4].map(scaleLine), svgEl('path', { class: 'tv-needle', stroke: '#e2401f', 'stroke-width': 1.4 }),
    circle(411, 66, 14.5, '#eeefee'), circle(411, 66, 2, '#b4b6b5'), circle(411, 108, 14.5, '#eeefee'), circle(411, 108, 3.2, '#e2401f'));
  for (const [i, turn] of [-120, -30, 40].entries()) {
    const x = 330 + i * 30;
    svg.append(words(x, 202, ['sound', 'tone', 'light'][i], 7, '#4a4d4e'), circle(x, 218, 10, '#4e5254'), circle(x, 218, 7.5, '#33363a'),
      svgEl('path', { d: `M${x} 217v-7`, stroke: '#eeefee', 'stroke-width': 1.5, transform: `rotate(${turn} ${x} 218)` }),
      rect(324 + i * 30, 240, 12, 18, 1.5, '#33363a'), rect(325.5 + i * 30, i % 2 ? 250 : 241.5, 9, 7, 1, '#8f9394'));
  }
  for (let i = 0; i < 4; i++) {
    const y = 203 + i * 20, light = circle(419, y, 7.5, '#f3f4f3');
    if (i === 3) light.setAttribute('class', 'tv-light');
    svg.append(circle(419, y + 1, 7.5, '#8f9394'), light);
  }
  svg.append(svgEl('path', { d: 'M314 278H432', stroke: '#8f9394' }),
    words(314, 296, `channels 1–${CHANNELS.length}`, 8, '#4a4d4e', 'start'), words(432, 296, '', 8, '#4a4d4e', 'end'));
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
  svg.querySelector('.tv-needle')!.setAttribute('d', `M${345 + channel * 8} 46V174`);
  svg.querySelector('.tv-word')!.textContent = on ? 'on' : 'off';
  for (const [i, line] of [...svg.querySelectorAll('.tv-line')].entries()) line.classList.toggle('is-lit', on && i === channel);
}

/** Every TV in the page: the card, its Feed tile and the one in the box. */
export function paintTvs(): void {
  for (const svg of document.querySelectorAll<SVGSVGElement>('svg.tv')) paint(svg);
}

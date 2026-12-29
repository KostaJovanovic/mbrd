// Ghost card copy and lifecycle. state.ts owns the items; this owns the words
// and the dismissal. Rows with `desktop: true` are hidden on mobile by CSS.

import { bus, dismissGhosts, hasContent, hasGhosts, isNotFoundBoard } from '../state.ts';
import type { Item } from '../board-model.ts';
import { icon } from '../util.ts';

export type HintRow = {
  icon: string;
  label: string;
  desktop?: true;
  /** A command that makes the row a button - see GhostCommands. */
  run?: 'addFiles' | 'addLink' | 'addNote';
};

export type Hint = {
  title: string;
  line?: string;
  rows?: readonly HintRow[];
  href?: string;
  go?: string;
  /** A command the card's button runs - see GhostCommands. */
  run?: 'appTour';
};

export type HintKey = 'drop' | 'move' | 'formats' | 'whimsy' | 'gone' | 'back';

export const HINTS: Readonly<Record<HintKey, Hint>> = Object.freeze({
  drop: {
    title: 'A surface for thinking',
    rows: [
      { icon: 'i-move', label: 'Drag or two fingers to pan' },
      { icon: 'i-find', label: 'Wheel or pinch to zoom' },
      { icon: 'i-select-all', label: 'Shift-drag to select', desktop: true },
    ],
    go: 'Show me around',
    run: 'appTour',
  },
  move: {
    title: 'Whatever you\'re gathering',
    rows: [
      { icon: 'i-plus', label: 'Drop files anywhere', run: 'addFiles' },
      { icon: 'i-link', label: 'Add a link', run: 'addLink' },
      { icon: 'i-pen', label: 'Write a note', run: 'addNote' },
    ],
  },
  formats: {
    title: 'Almost anything you have',
    rows: [
      { icon: 'i-picture', label: 'Images, video, audio, 3D' },
      { icon: 'i-edit-text', label: 'PDFs, documents, code' },
      { icon: 'i-music', label: 'Music becomes a playlist' },
    ],
  },
  whimsy: {
    title: 'Whimsy',
    line: 'Playful, or plain.',
  },

  gone: {
    title: '404',
    line: 'Nothing of ours lives at that address. This board is blank and it is not yours - nothing on it is saved, and your own is exactly where you left it.',
  },
  back: {
    title: 'Back to the board',
    line: 'Open the app at its own address. Your last board comes back with it.',
    href: '/',
    go: 'Open mbrd',
  },
});

/** The hint whose card holds a control rather than a paragraph. */
export const DIAL = 'whimsy';

/** The whimsy stops printed under the dial. A copy of WHIMSY in ui/look.ts,
 *  which canvas/ may not import: change both. The full stop is deliberate. */
export const STOPS: readonly string[] = Object.freeze(['Softish', 'Middle', 'Harsh.']);

/** The stop name for a level, for the value a screen reader reads out. */
export const stopName = (level: number): string => STOPS[level] || STOPS[1];

/** The key an item resolves to, falling back to the first hint. */
export const hintKey = (key: string | undefined): HintKey => {
  // SAFETY: the key is checked by what it finds in HINTS; one that finds
  // nothing takes 'drop'.
  return HINTS[key as HintKey] ? key as HintKey : 'drop';
};

/** A strip of tape as state.ts's tapeFor() places it. `edge` comes from a
 *  stored board, so it is any string. */
export type Tape = { edge: string; pos: number; rot?: number; len: number };

/** The same strip as CSS wants it: two percentages, an angle and a length. */
export type TapeStyle = { x: string; y: string; rot: string; len: string };

/** A strip of tape as CSS numbers, centred on a point of the card's edge (the
 *  stylesheet translates by -50%). Pure, for tests. */
export function tapeStyle(t: Tape): TapeStyle {
  const pos = `${t.pos}%`;
  const along: Record<string, [string, string]> =
    { top: [pos, '0%'], bottom: [pos, '100%'], left: ['0%', pos], right: ['100%', pos] };
  const [x, y] = along[t.edge] || along.top;
  const turn = t.edge === 'left' || t.edge === 'right' ? 90 : 0;
  return { x, y, rot: `${(t.rot || 0) + turn}deg`, len: `${t.len}px` };
}

/** Copy for a ghost item, falling back to the first hint for an unknown key. */
export function hintFor(key: string | undefined): Hint {
  return HINTS[hintKey(key)];
}

/** Handed in by main.ts: canvas/ may not import ui/ (tests/layers.test.js). */
type GhostCommands = {
  setWhimsy?: (level: number) => void,
  appTour?: () => void,
  addFiles?: () => void,
  addLink?: () => void,
  addNote?: () => void,
};

let cmds: GhostCommands | null = null;

/** Set a dial's thumb and its aria-valuetext: the printed stops are hidden
 *  from screen readers. */
function showLevel(dial: HTMLInputElement, level: string) {
  if (dial.value !== level) dial.value = level;
  dial.setAttribute('aria-valuetext', stopName(+level));
}

/** Keep every mounted dial on the level in `data-whimsy`, which the settings
 *  panel moves too. */
function watchWhimsy() {
  if (typeof MutationObserver !== 'function') return;
  const root = document.documentElement;
  new MutationObserver(() => {
    const level = root.dataset.whimsy ?? '1';
    for (const dial of document.querySelectorAll<HTMLInputElement>('.ghost-dial input'))
      showLevel(dial, level);
  }).observe(root, { attributes: true, attributeFilter: ['data-whimsy'] });
}

/** Wire a freshly built dial: drive the axis, and keep its own valuetext true. */
export function bindDial(dial: HTMLInputElement): void {
  showLevel(dial, dial.value);
  // Once per element: ui/feed.ts binds the slider buildGhostCard() already bound.
  if (dial.dataset.dialBound) return;
  dial.dataset.dialBound = '1';
  dial.addEventListener('input', () => {
    showLevel(dial, dial.value);
    cmds?.setWhimsy?.(+dial.value);
  });
}

export function initGhosts(commands: GhostCommands | null | undefined): void {
  cmds = commands || null;
  watchWhimsy();
  bus.on('items', () => {
    // dismissGhosts() emits 'items' itself; the re-entry stops here.
    if (!hasGhosts() || !hasContent()) return;
    // The not-found hints stay: they are the way off a dead address.
    if (isNotFoundBoard()) return;
    dismissGhosts();
  });
}

/** RENDERERS.ghost: a hint card. Structure only; the words come from HINTS by
 *  the item's key and the looks from items.css. */
export function buildGhostCard(item: Item): DocumentFragment {
  const said = typeof item.meta?.hint === 'string' ? item.meta.hint : '';
  // A fragment, so the tape is a sibling: the card's Softish mask would punch
  // holes in tape drawn inside it.
  const frag = document.createDocumentFragment();
  const card = document.createElement('div');
  card.className = 'card ghost-card';
  // In the DOM because Softish tears each hint differently (not by :nth-child).
  const key = hintKey(said);
  card.dataset.hint = key;
  const { title, line, rows, href, go: goes, run } = hintFor(said);
  // The dial prints its own title, centred over the track.
  if (key !== DIAL) {
    const head = document.createElement('div');
    head.className = 'ghost-title';
    head.textContent = title;
    card.append(head);
  }

  if (key === DIAL) {
    // An `input`, so canvas/input.ts lets the press through. .field is the
    // sidebar's own form row, styled once for both.
    const row = document.createElement('div');
    row.className = 'ghost-dial field is-dial';
    const head = document.createElement('span');
    head.textContent = title;
    row.append(head);

    const slider = document.createElement('input');
    slider.type = 'range';
    slider.min = '0';
    slider.max = '2';
    slider.step = '1';
    slider.value = document.documentElement.dataset.whimsy ?? '1';
    slider.setAttribute('aria-label', title);

    // Names rather than a <datalist>, which browsers draw badly or not at all.
    const stops = document.createElement('span');
    // Styled by class (quality.css); the id is per item, since the Feed and the
    // canvas can each hold a dial.
    stops.className = 'field-stops whimsy-stops';
    stops.id = `ghost-whimsy-stops-${item.id}`;
    stops.setAttribute('aria-hidden', 'true');
    for (const name of STOPS) {
      const stop = document.createElement('span');
      stop.textContent = name;
      stops.append(stop);
    }
    slider.setAttribute('aria-describedby', stops.id);
    row.append(slider, stops);

    bindDial(slider);
    card.append(row);
  } else if (rows) {
    const list = document.createElement('div');
    list.className = 'ghost-keys';
    for (const { icon: glyph, label, desktop, run: does } of rows) {
      const row = document.createElement(does ? 'button' : 'div');
      row.className = 'ghost-key';
      if (does) {
        row.setAttribute('type', 'button');
        row.addEventListener('click', () => cmds?.[does]?.());
      }
      // CSS drops it on Mobile.
      if (desktop) row.dataset.only = 'desktop';
      const word = document.createElement('span');
      word.textContent = label;
      row.append(icon(glyph), word);
      list.append(row);
    }
    card.append(list);
    // A command from the hint itself, as the href below is, never from the item.
    if (run) {
      const go = document.createElement('button');
      go.type = 'button';
      go.className = 'ghost-go';
      go.textContent = goes || title;
      go.addEventListener('click', () => cmds?.[run]?.());
      card.append(go);
    }
  } else {
    const body = document.createElement('div');
    body.className = 'ghost-line';
    body.textContent = line ?? '';
    card.append(body);
    // The href comes from the hint, never the item, so a board cannot put a
    // link on a card.
    if (href) {
      const go = document.createElement('a');
      go.className = 'ghost-go';
      go.href = href;
      go.textContent = goes || title;
      card.append(go);
    }
  }
  frag.append(card);

  // Built at every tier, shown by CSS at Softish, so the dial rebuilds nothing.
  for (const t of Array.isArray(item.meta?.tape) ? item.meta.tape : []) {
    const strip = document.createElement('div');
    strip.className = 'ghost-tape';
    const { x, y, rot, len } = tapeStyle(t);
    strip.style.setProperty('--t-x', x);
    strip.style.setProperty('--t-y', y);
    strip.style.setProperty('--t-rot', rot);
    strip.style.setProperty('--t-len', len);
    frag.append(strip);
  }
  return frag;
}

// A swatch opened: its card, large, and under it the colour in each way people
// write one, a press of a row copying it, and a button to change it. Built on
// open, and gone once shut.
// Reaches document only inside openSwatch().

import { copyHex } from '../clipboard.ts';
import { oklch, parseHex } from '../color.ts';
import { byId, isLooking, lockedAway, setSwatchHex, timelinePlaying } from '../state.ts';
import { buildContent, swatchHex } from '../canvas/renderers.ts';
import { div, icon, makeEl } from '../util.ts';
import { hexToHsv, pickColor } from './color-picker.ts';
import { holdStatus, openModal } from './dialog.ts';

/** What a colour is called in each, and how it is written there. CMYK is plain
 *  arithmetic, as design programs start from: no ink or paper is known here. */
export function colourFormats(hex: string): [name: string, value: string][] {
  const [r, g, b] = parseHex(hex);
  const { h, s, v } = hexToHsv(hex)!;
  const l = v * (1 - s / 2);
  const sl = l > 0 && l < 1 ? (v - l) / Math.min(l, 1 - l) : 0;
  const { L, C, h: turn } = oklch(r, g, b);
  const grey = r === g && g === b;
  const pc = (n: number) => `${Math.round(n * 100)}%`;
  const deg = Math.round(h) % 360;
  const ink = (n: number) => pc(v ? (v - n / 255) / v : 0);
  return [
    ['HEX', hex.toUpperCase()],
    ['RGB', `rgb(${r}, ${g}, ${b})`],
    ['HSL', `hsl(${deg}, ${pc(sl)}, ${pc(l)})`],
    ['HSB', `${deg}°, ${pc(s)}, ${pc(v)}`],
    ['CMYK', `${ink(r)}, ${ink(g)}, ${ink(b)}, ${pc(1 - v)}`],
    ['OKLCH', `oklch(${+(L * 100).toFixed(1)}% ${grey ? 0 : +C.toFixed(3)} ${grey ? 0 : +turn.toFixed(1)})`],
  ];
}

let open = false;

/** Open swatch `id`; anything else is left alone. */
export async function openSwatch(id: string): Promise<void> {
  const item = byId(id);
  if (open || item?.type !== 'swatch') return;
  open = true;
  const now = () => swatchHex(byId(id)?.meta?.hex);
  const named = item.name && item.name.toLowerCase() !== now() ? item.name : 'Colour';

  const box = makeEl('dialog');
  box.id = 'swatch-box';
  box.setAttribute('aria-label', named);
  box.tabIndex = -1;

  const card = div('swatch-alone');
  card.inert = true;

  const sheet = div('swatch-sheet');
  const head = makeEl('header', 'sheet-head');
  const title = makeEl('h2', 'sheet-title');
  title.textContent = named;
  const shut = makeEl('button', 'sheet-btn sheet-close');
  shut.type = 'button';
  shut.title = 'Close  Esc';
  shut.setAttribute('aria-label', 'Close');
  shut.append(icon('i-close'));
  head.append(title, shut);
  const rows = div('btn-row');
  const fill = () => {
    card.replaceChildren(buildContent(byId(id) ?? item));
    rows.replaceChildren(...colourFormats(now()).map(([name, value]) => {
      const row = makeEl('button');
      row.type = 'button';
      row.title = 'Copy';
      const kind = makeEl('span', 'swatch-kind');
      kind.textContent = name;
      const says = makeEl('span', 'swatch-value');
      says.textContent = value;
      row.append(kind, says, icon('i-duplicate'));
      row.addEventListener('click', () => copyHex(value));
      return row;
    }));
  };
  fill();
  sheet.append(head, rows);
  // Nobody changes what they may only look at, or what somebody else has locked.
  if (!isLooking() && !timelinePlaying() && !lockedAway(item)) {
    const foot = div('ask-row');
    const change = makeEl('button');
    change.type = 'button';
    change.textContent = 'Change colour';
    change.addEventListener('click', async () => {
      const picked = await pickColor({ title: 'Change colour', go: 'Change', value: now() });
      if (!picked || !byId(id)) return;
      setSwatchHex(id, picked);
      fill();
    });
    foot.append(change);
    sheet.append(foot);
  }
  box.append(card, sheet);
  document.body.append(box);

  const closed = openModal(box, (signal, close) => shut.addEventListener('click', close, { signal }));
  const letGo = holdStatus(box);
  // The box itself, so no row opens with a ring round it.
  box.focus();
  await closed;
  letGo();
  box.remove();
  open = false;
}

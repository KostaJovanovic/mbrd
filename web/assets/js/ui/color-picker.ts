// Colour picker — replaces <input type="color"> so the choice stays in
// the app's dialog. HSV (not OKLCH) because every sRGB value must be
// reachable and no region dead.

import { capturePointerSafely, clamp } from '../util.ts';
import { parseHex } from '../color.ts';
import { openModal } from './dialog.ts';

/** A colour as this module holds it: hue in degrees, the other two in 0..1. */
type Hsv = { h: number, s: number, v: number };

/** What a caller may say about the question. Everything has a default. */
export type PickOptions = {
  title?: string,
  go?: string,
  cancel?: string,
  value?: string,
};

/** The one open at a time, if any. Two modal dialogs is two focus traps. */
let current: Promise<string | null> | null = null;

// --- The colour, as three numbers and as six digits ---

/** HSV to `#rrggbb`, lowercase, as swatches and `<input type="color">` take it.
 *  `h` in degrees, `s` and `v` in 0..1. */
function hsvToHex(h: number, s: number, v: number): string {
  const c = v * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const m = v - c;
  const rgb = hp < 1 ? [c, x, 0]
    : hp < 2 ? [x, c, 0]
    : hp < 3 ? [0, c, x]
    : hp < 4 ? [0, x, c]
    : hp < 5 ? [x, 0, c]
    : [c, 0, x];
  return '#' + rgb
    .map(n => Math.round((n + m) * 255).toString(16).padStart(2, '0'))
    .join('');
}

/** `#rrggbb` or `#rgb` to HSV, the `#` left out or not, or null: a half-typed hex is
 *  normal, and grey would fight the typing. */
export function hexToHsv(raw: unknown): Hsv | null {
  const s = '#' + String(raw ?? '').trim().toLowerCase().replace(/^#/, '');
  const full = /^#[0-9a-f]{6}$/.test(s) ? s
    : /^#[0-9a-f]{3}$/.test(s) ? '#' + s.slice(1).replace(/./g, c => c + c)
      : null;
  if (!full) return null;

  const [r, g, b] = parseHex(full).map(n => n / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) {
    h = 60 * (max === r ? (((g - b) / d) % 6) : max === g ? (b - r) / d + 2 : (r - g) / d + 4);
    if (h < 0) h += 360;
  }
  return { h, s: max ? d / max : 0, v: max };
}

// --- The dialog ---

/** Ask for a colour: `#rrggbb`, or null for every way out, including no document
 *  or markup. */
export async function pickColor(opts: PickOptions = {}): Promise<string | null> {
  if (typeof document === 'undefined') return null;
  // SAFETY: #pick is the <dialog> in index.html. A cast, not instanceof: the showModal test
  // below also covers an engine with no HTMLDialogElement, where instanceof would throw.
  const el = document.getElementById('pick') as HTMLDialogElement | null;
  if (!el || typeof el.showModal !== 'function') return null;

  while (current) await current;
  const done = openWith(el, {
    title: 'Add a colour', go: 'Add', cancel: 'Cancel', value: '#8a8a8a', ...opts,
  });
  current = done;
  try {
    return await done;
  } finally {
    current = null;
  }
}

async function openWith(el: HTMLDialogElement, o: Required<PickOptions>): Promise<string | null> {
    // These ids are inside #pick in index.html; a missing one is a broken build.
  const title = document.getElementById('pick-title')!;
  const area = document.getElementById('pick-area')!;
  const dot = document.getElementById('pick-dot')!;
    // SAFETY: both ranges are <input> inside #pick, found and duck-typed above.
  const hue = document.getElementById('pick-hue') as HTMLInputElement;
  // SAFETY: as above.
  const hex = document.getElementById('pick-hex') as HTMLInputElement;
  const go = document.getElementById('pick-go')!;
  const cancel = document.getElementById('pick-cancel')!;

  title.textContent = o.title;
  go.textContent = o.go;
  cancel.textContent = o.cancel;

    // The numbers are the state and the hex a view of them: black loses hue and
    // saturation, so reading state back from the hex would lose the hue.
  let { h, s, v } = hexToHsv(o.value) ?? { h: 0, s: 0, v: 0.54 };

  const paint = () => {
    const value = hsvToHex(h, s, v);
    // The hue at full strength is the square's own background; the two
    // gradients over it in the stylesheet do the rest.
    area.style.setProperty('--hue', String(Math.round(h)));
    area.style.setProperty('--picked', value);
    dot.style.left = s * 100 + '%';
    dot.style.top = (1 - v) * 100 + '%';
    area.setAttribute('aria-valuenow', String(Math.round(s * 100)));
    area.setAttribute('aria-valuetext',
      `${value}, saturation ${Math.round(s * 100)} percent, brightness ${Math.round(v * 100)} percent`);
    el.style.setProperty('--picked', value);
    return value;
  };

  const paintAll = () => {
    hue.value = String(Math.round(h));
    hex.value = paint().toUpperCase();
  };
  paintAll();

  // Escape and the backdrop leave this at null; only Go sets it.
  let answer: string | null = null;
    // A drag released outside the square lands on the dialog, which reads as the
    // backdrop and would throw the colour away.
  let dragged = false;

  const closed = openModal(el, (signal, shut) => {
    const close = (choice: string | null) => { answer = choice; shut(); };

    const atPointer = (e: PointerEvent) => {
      const r = area.getBoundingClientRect();
      if (!r.width || !r.height) return;
      s = clamp((e.clientX - r.left) / r.width, 0, 1);
      v = 1 - clamp((e.clientY - r.top) / r.height, 0, 1);
      hex.value = paint().toUpperCase();
    };

    const onDown = (e: PointerEvent) => {
      // The primary button only: a right-click inside the square is a context
      // menu, not a colour.
      if (e.button !== 0) return;
      dragged = true;
      capturePointerSafely(area, e.pointerId);
      area.focus();
      atPointer(e);
      e.preventDefault();
    };
    const onMove = (e: PointerEvent) => { if (area.hasPointerCapture(e.pointerId)) atPointer(e); };
    const onUp = (e: PointerEvent) => {
      if (area.hasPointerCapture(e.pointerId)) area.releasePointerCapture(e.pointerId);
      // Cleared after the click this release will generate, not before it.
      setTimeout(() => { dragged = false; }, 0);
    };

      // Two axes: across is saturation, up is brightness, 1% a press, 10% with shift.
    const onAreaKey = (e: KeyboardEvent) => {
      const step = (e.shiftKey ? 0.1 : 0.01);
      const moves: Record<string, [number, number] | undefined> = {
        ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step],
      };
      const d = moves[e.key];
      if (!d) return;
      s = clamp(s + d[0], 0, 1);
      v = clamp(v + d[1], 0, 1);
      hex.value = paint().toUpperCase();
      e.preventDefault();
    };

    const onHue = () => { h = Number(hue.value); hex.value = paint().toUpperCase(); };

      // Typed hex: anything not yet a colour is left alone, and put back on the way out.
    const onHexInput = () => {
      const got = hexToHsv(hex.value);
      if (!got) return;
      ({ h, s, v } = got);
      hue.value = String(Math.round(h));
      paint();
    };
    const onHexBlur = () => { hex.value = hsvToHex(h, s, v).toUpperCase(); };

    // Enter is the go button from anywhere in the panel except a button, which
    // already answers Enter by being pressed.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.target instanceof HTMLButtonElement) return;
      e.preventDefault();
      close(hsvToHex(h, s, v));
    };

    area.addEventListener('pointerdown', onDown, { signal });
    area.addEventListener('pointermove', onMove, { signal });
    area.addEventListener('pointerup', onUp, { signal });
    area.addEventListener('pointercancel', onUp, { signal });
    area.addEventListener('keydown', onAreaKey, { signal });
    hue.addEventListener('input', onHue, { signal });
    hex.addEventListener('input', onHexInput, { signal });
    hex.addEventListener('blur', onHexBlur, { signal });
    go.addEventListener('click', () => close(hsvToHex(h, s, v)), { signal });
    cancel.addEventListener('click', () => close(null), { signal });
    el.addEventListener('keydown', onKey, { signal });
  }, { hold: () => dragged });
    // Focus lands on the square; nothing here is destructive.
  area.focus();
  await closed;
  return answer;
}

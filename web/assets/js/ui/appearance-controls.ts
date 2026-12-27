// Look tab controls: rows, wiring, sync with the look model.
// All deps arrive via initAppearanceControls() — this imports nothing from
// ui/appearance.ts, keeping the arrow one way. `current` is a getter because
// a board load replaces the whole look object.

import { setSetting } from '../state.ts';
import { readToken, toHex } from '../util.ts';
import { defaultName, faceMenu, faceName } from './fonts.ts';
import { field, nameResets } from './controls.ts';
import { pickColor } from './color-picker.ts';
import { openAnchored, menuButton } from './menu.ts';
import type { MenuEntry } from './menu.ts';

// Deferred to init time so this module imports without a browser.
let ROOT: HTMLElement | null = null;

/** Look-tab row spec. Union because each control shape has distinct fields. */
export type FontControl = { var: string, label: string, host: string, type: 'font' };
export type ColorControl = { var: string, label: string, host: string, type: 'color' };
export type RangeControl = {
  var: string, label: string, host: string, type: 'range',
  min: number, max: number, step: number, unit?: string,
};
export type ControlSpec = FontControl | ColorControl | RangeControl;

/** The look as the panel reads it. Type lives here to keep the import arrow one-way. */
export type Look = {
  whimsy: number,
  palette: string,
  vars: Record<string, string>,
  auto?: boolean,
  derived?: boolean,
  dark?: boolean,
};

/** Deps injected by initAppearanceControls(). */
export type LookDeps = {
  CONTROLS: readonly ControlSpec[],
  HOSTS: Record<string, string>,
  WHIMSY: readonly string[],
  ALL_SOURCES_STOP: number,
  ALL_SOURCES_MAX: number,
  current: () => Look,
  setVar: (name: string, value: string) => void,
  previewWhimsy: (level: number | string) => void,
  settleWhimsy: () => void,
  setPalette: (name: string) => void,
  goDynamic: () => void,
  sourceCount: () => number,
  dynamicOn: () => boolean,
  /** Dynamic, but still in Neutral for want of pictures. */
  dynamicWaiting: () => boolean,
  /** A pigment written by hand rather than by a palette or by the pictures. */
  handPicked: () => boolean,
};

// Filled by initAppearanceControls() before any use.
let d!: LookDeps;

// Nullable because the tab may not be built yet.
// SAFETY: only ever given #opt-whimsy and #opt-palette-sources, 'range' rows that panel.ts buildRange() makes <input>s.
const rangeInput = (id: string) => document.getElementById(id) as HTMLInputElement | null;

/** Wire up the look-model deps. Called once at boot. */
export function initAppearanceControls(deps: LookDeps) {
  d = deps;
  ROOT = document.documentElement;
}

/** Built rows keyed by CSS token name. */
type Row = {
  input: HTMLButtonElement | HTMLInputElement,
  /** A slider's number; the other rows show theirs on the button. */
  out: HTMLOutputElement | null,
  spec: ControlSpec,
};
export const inputs = new Map<string, Row>();

// Sentinel for the "colours from photos" palette mode. Not a real palette name.
export const DYNAMIC = 'dynamic';

/** Sentinel for a pigment chosen by hand: not a menu row, a state the Pigment row
 *  puts the control into. Picking a palette forgets it. */
export const CUSTOM = 'custom';

export function buildControls() {
  const hosts: Record<string, HTMLElement> = {};
  for (const [name, id] of Object.entries(d.HOSTS)) {
    const node = document.getElementById(id);
    if (node) { node.replaceChildren(); hosts[name] = node; }
  }
  if (!Object.keys(hosts).length) return;
  // Hosts were emptied above; stale rows would point at detached nodes.
  inputs.clear();

  for (const c of d.CONTROLS) {
    const host = hosts[c.host];
    if (!host) continue;
    // An <output> before a button takes the label's click from it, and only the
    // button's own words would answer.
    const { label, head, out } = field(c.label, { out: c.type === 'range' });

    let input: HTMLButtonElement | HTMLInputElement;
    if (c.type === 'font') {
      // The panel's picker (buildPicker() in ui/panel.ts), built here because
      // its rows are this module's: every face in its own face.
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'field-picker';
      const name = document.createElement('span');
      name.className = 'field-picker-name';
      btn.append(name);
      menuButton(btn, () => openAnchored(btn.getBoundingClientRect(),
        faceMenu(defaultStack(c.var), f => f.stack === (btn.dataset.value ?? ''), f => {
          d.setVar(c.var, f.stack);
          // setVar() repaints no control. Every one, since the body's Default can follow the display face.
          syncControls();
        }), { label: c.label, owner: btn, focus: true }));
      input = btn;
    } else if (c.type === 'color') {
      input = document.createElement('button');
      input.type = 'button';
      input.className = 'pigment-swatch';
      const swatch = input;
      input.addEventListener('click', async () => {
        const raw = (d.current().vars[c.var] ?? getComputedStyle(ROOT!).getPropertyValue(c.var)).trim();
        const picked = await pickColor({ title: 'Pigment', value: toHex(raw) || '#000000' });
        if (!picked) return;
        d.setVar(c.var, picked);
              // setVar() repaints nothing, and this swatch shows the value it wrote.
        swatch.style.background = picked;
      });
    } else {
      const slider = document.createElement('input');
      input = slider;
      slider.type = 'range';
      slider.min = String(c.min); slider.max = String(c.max); slider.step = String(c.step);
      slider.addEventListener('input', () => {
        out!.textContent = format(slider.value, c);
        d.setVar(c.var, slider.value + (c.unit || ''));
      });
      // To the whimsy tier's own value, which is what no override means.
      nameResets(head, slider, 'the default', () => { d.setVar(c.var, ''); syncControls(); });
    }

    label.append(input);
    host.append(label);
    inputs.set(c.var, { input, out, spec: c });
  }
  syncControls();
}

/** The stack a font token has with no choice made. Only the sheet knows it, so the choice steps aside for the read. */
function defaultStack(token: string) {
  const { style } = ROOT!;
  const own = style.getPropertyValue(token);
  style.removeProperty(token);
  const stack = readToken(token);
  if (own) style.setProperty(token, own);
  return stack;
}

/** Write a face picker's value ('' is Default) and its name, in the face `shown`. */
function paintFace(btn: HTMLElement, value: string, shown: string) {
  btn.dataset.value = value;
  const name = btn.querySelector<HTMLElement>('.field-picker-name');
  if (!name) return;
  name.textContent = value ? faceName(value) : defaultName(shown);
  name.style.fontFamily = shown;
}

export function syncControls() {
  const computed = getComputedStyle(ROOT!);
  for (const [name, { input, out, spec }] of inputs) {
    const raw = (d.current().vars[name] ?? computed.getPropertyValue(name)).trim();
    if (spec.type === 'font') {
      // Use vars, not computed — computed resolves to a stack matching no option.
      paintFace(input, d.current().vars[name] ?? '', raw);
    } else if (spec.type === 'color') {
      input.style.background = toHex(raw) || '#000000';
    } else {
      const n = parseFloat(raw);
      input.value = String(Number.isFinite(n) ? n : spec.min);
      if (out) out.textContent = format(input.value, spec);
    }
  }
  const whimsy = rangeInput('opt-whimsy');
  if (whimsy) whimsy.value = String(d.current().whimsy);

  syncPaletteMode();
}

// Sync palette menu + source dial only. Separate from syncControls() to avoid
// overwriting a colour input mid-drag.
export function syncPaletteMode() {
  const dynamic = d.dynamicOn();
  const el = document.getElementById('opt-palette');
  // Dispatch repaint rather than calling paintPicker() to avoid a circular import.
  if (el) {
    // Dynamic first: it is also a look with pigment tokens written into it,
    // and the machine having chosen them is the more useful of the two facts.
    el.dataset.value = dynamic || d.dynamicWaiting() ? DYNAMIC
      : d.handPicked() ? CUSTOM
      : (d.current().palette || 'papyrus');   // what an empty one is
    el.dispatchEvent(new CustomEvent('repaint'));
  }
  // Source-count dial only applies once the pictures colour the board.
  const field = document.getElementById('palette-sources-field');
  if (field) field.hidden = !dynamic;
  syncPaletteSources();
}

export function syncPaletteSources() {
  const input = rangeInput('opt-palette-sources');
  const out = document.getElementById('opt-palette-sources-out');
  const n = d.sourceCount();
  const all = n >= d.ALL_SOURCES_MAX;
  if (input && document.activeElement !== input) {
    input.value = String(all ? d.ALL_SOURCES_STOP : n);
  }
  if (!out) return;
  // "Every photo" at the top stop; no live count since it shifts as photos arrive.
  out.textContent = all ? 'Every photo' : `${n} photo${n === 1 ? '' : 's'}`;
}

export function wirePaletteSources() {
  const input = rangeInput('opt-palette-sources');
  if (!input) return;
  input.max = String(d.ALL_SOURCES_STOP);
  input.value = String(d.sourceCount() >= d.ALL_SOURCES_MAX ? d.ALL_SOURCES_STOP : d.sourceCount());
  input.addEventListener('input', () => {
    const n = +input.value;
    setSetting('paletteSources', n >= d.ALL_SOURCES_STOP ? 0 : n);
  });
  syncPaletteSources();
}

export function wireWhimsy() {
  const input = rangeInput('opt-whimsy');
  if (!input) return;
  input.max = String(d.WHIMSY.length - 1);
  input.value = String(d.current().whimsy);
  // Live while dragged, one Timeline step on release.
  input.addEventListener('input', () => d.previewWhimsy(input.value));
  input.addEventListener('change', () => d.settleWhimsy());
}

/** Every face the font menus offer, by its name there. */
function faces(token: string) {
  const out = new Map<string, string>();
  const read = (rows: MenuEntry[]) => {
    for (const row of rows) {
      if (row.cols) row.cols.forEach(read);
      else if (row.label && row.font) out.set(row.label, row.font);
    }
  };
  read(faceMenu(defaultStack(token), () => false, () => {}));
  return out;
}

/** The faces, the pigment and the corners for a caller with no panel (ui/mcp.ts).
 *  A set of '' goes back to the default. */
export function lookRows() {
  const computed = getComputedStyle(ROOT!);
  return d.CONTROLS.map(c => {
    const own = d.current().vars[c.var];
    const set = (value: string) => { d.setVar(c.var, value); syncControls(); };
    if (c.type === 'font') {
      const all = faces(c.var);
      return { id: c.var.slice(2), label: c.label, value: own ? faceName(own) : 'default', options: ['default', ...all.keys()],
        set: (v: string) => set(all.get(v) ?? '') };
    }
    const raw = (own ?? computed.getPropertyValue(c.var)).trim();
    if (c.type === 'color') return { id: 'pigment', label: c.label, value: toHex(raw) ?? raw, colour: true, set };
    return { id: 'corner-radius', label: c.label, value: String(parseFloat(raw)), min: c.min, max: c.max,
      set: (v: string) => set(v + (c.unit ?? '')) };
  });
}

function format(value: string, spec: RangeControl) {
  const n = parseFloat(value);
  const decimals = spec.step >= 1 ? 0 : String(spec.step).split('.')[1].length;
  return n.toFixed(decimals) + (spec.unit || '');
}

export function wirePalette() {
  const el = document.getElementById('opt-palette');
  if (!el) return;
  el.addEventListener('pick', e => {
    // SAFETY: panel.ts buildPicker() dispatches 'pick' on #opt-palette with an Option value, a string.
    const value = (e as CustomEvent<string>).detail;
    if (value === DYNAMIC) d.goDynamic();
    else d.setPalette(value);
  });
}


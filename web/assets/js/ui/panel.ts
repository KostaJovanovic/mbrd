// Sidebar panel, built from ui/settings-schema.ts. Built once, never rebuilt.
// paint() writes values and toggles `hidden`. Controls that do not apply are
// hidden (not disabled). Three tab panels all in the DOM, one visible at a time.

// Layout mode decides what is on screen — ui/sidebar.ts owns the subscription.
import { board } from '../state.ts';
import { cssMs, icon, makeEl as make, readToken, reducedMotion } from '../util.ts';
import { isPatchPage } from '../page.ts';
import { field, fieldStops, nameResets } from './controls.ts';
import { setMarked } from './wordmark.ts';
import {
  ICONS, LIVE_ICONS, TABS, SECTIONS, buttonVisible, controlVisible, controlEnabled, sectionVisible,
} from './settings-schema.ts';
import { chip, openAnchored, menuButton } from './menu.ts';
import type {
  ButtonsControl, CheckControl, Control, Ctx, HintControl, LiveIcon,
  PickerControl, RangeControl, Section, SlotControl, TextControl,
} from './settings-schema.ts';

/** One built control. `owner` says whether it needs a board, which a section may
 *  answer for all under it. */
type Built = {
  c: Control,
  owner: Section,
  wrap: HTMLElement,
  input: HTMLInputElement | null,
  out: HTMLOutputElement | null,
  nodes: HTMLElement[] | null,
};

/** Every built control, in build order. */
const built: Built[] = [];
/** section id -> its <section> element. */
const sections = new Map<string, HTMLElement>();
/** tab id -> { tab, panel }. */
const tabs = new Map<string, { tab: HTMLButtonElement, panel: HTMLElement }>();

let currentTab = TABS[0].id;

// The heading being built, for the length of buildSection(): the builders get
// only the control.
let building: Section | null = null;

const ctx = (): Ctx => ({
  mobile: board.layoutMode === 'mobile',
  patch: isPatchPage(),
});

/**
 * Build the panel into a sidebar shell, before initAppearance() and initAudio().
 * Buttons carry `data-cmd`, answered in ui/sidebar.ts.
 */
export function buildPanel(root = document.getElementById('sidebar')) {
  const strip = root?.querySelector<HTMLElement>('.side-tabs');
  const body = root?.querySelector<HTMLElement>('.side-body');
  if (!strip || !body) return;
  built.length = 0;
  liveIcons.length = 0;
  reveals.length = 0;
  sections.clear();
  tabs.clear();
  strip.replaceChildren();
  body.replaceChildren();

  for (const t of TABS) {
    const tab = make('button', 'side-tab');
    tab.type = 'button';
    tab.id = `tab-${t.id}`;
    tab.textContent = t.label;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', `panel-${t.id}`);
    tab.addEventListener('click', () => showTab(t.id));
    strip.append(tab);

    const panel = make('div', 'side-panel');
    panel.id = `panel-${t.id}`;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', tab.id);
    body.append(panel);

    tabs.set(t.id, { tab, panel });
  }

  strip.setAttribute('role', 'tablist');
  // Removed first, so a second build does not leave two listeners on one
  // strip. `strip` itself survives every rebuild, unlike its children.
  strip.removeEventListener('keydown', onTabKey);
  strip.addEventListener('keydown', onTabKey);

  for (const { box } of SECTIONS) if (box) document.getElementById(box)?.replaceChildren();
  for (const section of SECTIONS) {
    const panel = section.box ? document.getElementById(section.box) : tabs.get(section.tab)?.panel;
    if (panel) panel.append(buildSection(section));
  }

  showTab(TABS[0].id);
  paintPanel();
}

/** The tab strip's keyboard: arrows move and select. */
function onTabKey(e: KeyboardEvent) {
  const order = TABS.map(t => t.id);
  const i = order.indexOf(currentTab);
  let next: string | undefined;
  if (e.key === 'ArrowRight') next = order[(i + 1) % order.length];
  else if (e.key === 'ArrowLeft') next = order[(i - 1 + order.length) % order.length];
  else if (e.key === 'Home') next = order[0];
  else if (e.key === 'End') next = order[order.length - 1];
  if (!next) return;
  e.preventDefault();
  showTab(next);
  tabs.get(next)?.tab.focus();
}

/** Show one tab. Roving tabindex, so the strip is one stop in the tab order. */
function showTab(id: string) {
  if (!tabs.has(id)) return;
  currentTab = id;
  for (const [key, { tab, panel }] of tabs) {
    const on = key === id;
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
    tab.classList.toggle('is-on', on);
    panel.hidden = !on;
  }
}

/** Show a control with its tab and fold open, focused (the S box's row). Opens
 *  without animation: the panel is already sliding in. */
export function revealControl(el: HTMLElement) {
  const tab = el.closest('.side-panel')?.id.replace(/^panel-/, '');
  if (tab) showTab(tab);
  const fold = el.closest('details');
  if (fold) fold.open = true;
  el.scrollIntoView({ block: 'center' });
  el.focus({ preventScroll: true });
}

// --- Sections and controls ---

function buildSection(spec: Section) {
  const el = make('section', spec.column ? 'side-sec side-col' : 'side-sec');
  el.id = `sec-${spec.id}`;
  if (spec.title) {
    const h2 = make('h2', 'vh');
    h2.textContent = spec.title;
    el.append(h2);
  }

  // The fold is assembled first and appended last, so a section reads in the
  // schema's order without `advanced` needing to be a nesting level in the data.
  let fold: HTMLDetailsElement | null = null;
    // The box the current run of `reveal` rows goes into.
  let run: Reveal | null = null;
  // `belowFold` rows, held back until the fold is in, so they stay in view
  // under its summary whether it is open or shut.
  const below = document.createDocumentFragment();
  building = spec;
  for (const c of spec.controls) {
    const node = buildControl(c);
    if (!node) continue;
    const side = c.belowFold ? below : c.advanced ? foldBody(fold ??= buildFold(spec)) : el;
    if (!c.reveal) run = null;
    else if (!run) {
      const box = make('div', 'reveal-body');
      box.hidden = true;
      side.append(box);
      run = { box, rows: [], shown: null, running: null };
      reveals.push(run);
    }
    if (run) run.rows.push({ c, node });
    const host = run?.box ?? side;
        // A tip takes the row before it, so the (?) ends that row. Never a summary.
    const prev = host.lastElementChild;
    if (c.type === 'hint' && c.tip && prev && prev.tagName !== 'SUMMARY') {
      node.prepend(prev);
    }
    host.append(node);
  }
  building = null;
  if (fold) el.append(fold);
  el.append(below);
  if (spec.id) sections.set(spec.id, el);
  return el;
}

function buildFold(spec: Section) {
  const details = make('details', 'advanced');
  if (spec.foldId) details.id = spec.foldId;
  const summary = make('summary');
  summary.append(...lead(`fold:${spec.id}`), spec.fold || spec.foldLabel || 'Advanced', icon('i-chevron-right', 'row-chevron'));
    // One box to animate: a grid row grows only with one child (.fold-body).
  details.append(summary, make('div', 'fold-body'));
  openAndShut(details, summary);
  return details;
}

/**
 * A fold's motion, read off the sheet, so whimsy sets the speed and quality.css's
 * flattened durations apply. No overshoot: `--ease-back` makes rows arrive twice.
 * Shutting asks `--ease-in`, which reversed keyframes turn into a gentle arrival.
 */
function foldMotion(opening: boolean) {
  return {
    duration: reducedMotion() ? 0 : cssMs('--dur-base', 0),
    easing: readToken(opening ? '--ease' : '--ease-in'),
  };
}

/**
 * Open and shut a fold on a measured height. Script writes `open` at the start of
 * opening and the end of shutting, since a <details> stops rendering its body the
 * moment it loses it. `target` is where the fold is heading.
 */
function openAndShut(details: HTMLDetailsElement, summary: HTMLElement) {
  let running: Animation | null = null;
  let target: boolean | null = null;

  summary.addEventListener('click', e => {
    const body = foldBody(details);
    e.preventDefault();

    const opening = !(target ?? details.open);
    target = opening;
    details.classList.toggle('is-closing', !opening);
      // A press mid-flight reverses from where it is; cancelling would jump.
    if (running) { running.reverse(); return; }
    if (opening) details.open = true;

    const anim = slideBox(body, opening);
    running = anim;

    anim.finished.then(() => {
      if (running !== anim) return;
      running = null;
      // Where it ended up, which a reverse may have changed since it started.
      const opened = target;
      target = null;
      settleBox(body, anim);
      details.classList.remove('is-closing');
      if (!opened) details.open = false;
    }, () => {});
  });
}

/** One box growing to its own height, or back, for folds and `reveal` runs alike.
 *  The caller owns what the box means. */
function slideBox(body: HTMLElement, opening: boolean): Animation {
  // Read while the box is rendered, or it measures zero.
  const full = body.scrollHeight;
    // The gap is the body's margin so it travels too.
  const { marginTop, marginBottom } = getComputedStyle(body);
  const { duration, easing } = foldMotion(opening);
    // Only while moving, or focus rings stay clipped. `clip` with a margin lets a
    // hovered row lift past the edge; engines without it keep `hidden`.
  body.style.overflow = 'hidden';
  body.style.overflow = 'clip';
  body.style.setProperty('overflow-clip-margin', `${SLIDE_BLEED}px`);
  body.style.clipPath = `inset(-${SLIDE_BLEED}px -${SLIDE_BLEED}px 0 -${SLIDE_BLEED}px)`;
    // Rows don't animate their own hover meanwhile (.is-sliding).
  body.classList.add('is-sliding');
    // Height and gap only: a slide or fade washes out the rows' 1px borders.
  return body.animate([
    { height: '0px', marginTop: '0px', marginBottom: '0px' },
    { height: `${full}px`, marginTop, marginBottom },
  ], { duration, easing, direction: opening ? 'normal' : 'reverse', fill: 'both' });
}

/** Hand the box back its own sizing once the movement has landed. */
function settleBox(body: HTMLElement, anim: Animation) {
  // Cancel rather than leave the fill: the box sizes itself again, and where
  // it ended up is the caller's state to hold, not a held keyframe's.
  anim.cancel();
  body.style.overflow = '';
  body.style.removeProperty('overflow-clip-margin');
  body.style.clipPath = '';
  body.classList.remove('is-sliding');
}

/** How far a hovered row may stand out of a moving box: Softish's 3px lift and
 *  its 1.04 grow on a full-width button, with room to spare. */
const SLIDE_BLEED = 12;

/** Where a fold's rows live; buildFold() always makes it. */
const foldBody = (details: HTMLDetailsElement) => details.querySelector<HTMLElement>('.fold-body')!;

// --- Reveal runs ---

/** A run of `reveal` rows and their box. `shown` is null until the first paint,
 *  so a panel built open doesn't animate. */
type Reveal = {
  box: HTMLElement, rows: { c: Control, node: HTMLElement }[], shown: boolean | null, running: Animation | null,
};
const reveals: Reveal[] = [];

/** Open or shut a reveal box like a fold. The box carries `hidden`, or it would
 *  measure zero. */
function paintReveal(r: Reveal, shown: boolean) {
  if (r.shown === shown) return;
  const first = r.shown === null;
  r.shown = shown;
  // Turned round mid-flight from where it has got to, as a fold is - see
  // openAndShut(). The box is still unhidden during a close.
  if (r.running && r.box.isConnected) { r.running.reverse(); return; }
  r.running?.cancel();
  r.running = null;
  // The first paint is the panel arriving, not a change to watch.
  if (first || !r.box.isConnected) { r.box.hidden = !shown; return; }
  if (shown) r.box.hidden = false;
  const anim = slideBox(r.box, shown);
  r.running = anim;
  if (shown) followEdge(r.box, () => r.running === anim);
  anim.finished.then(() => {
    if (r.running !== anim) return;   // a newer turn owns the box now
    r.running = null;
    settleBox(r.box, anim);
    // r.shown, not `shown`: a reverse may have changed where it was going.
    if (!r.shown) r.box.hidden = true;
  }, () => {});   // cancelled mid-flight by the change that replaced it
}

/**
 * Keep the opening box's growing edge on screen, a frame at a time, never past
 * the section's top.
 */
function followEdge(box: HTMLElement, live: () => boolean) {
  const scroller = box.closest<HTMLElement>('.side-body');
  if (!scroller) return;
  const pad = Number.parseFloat(getComputedStyle(scroller).paddingBottom) || 0;
  const head = box.closest('.side-sec') ?? box;
  const step = () => {
    const view = scroller.getBoundingClientRect();
    const below = box.getBoundingClientRect().bottom + pad - view.bottom;
    const room = head.getBoundingClientRect().top - view.top;
    const by = Math.min(below, room);
    if (by > 0) scroller.scrollTop += by;
    if (live()) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** The icon a row starts with, if it has one - see ICONS in settings-schema.ts. */
function lead(key: string | undefined): SVGElement[] {
  const name = key && ICONS[key];
  if (!name) return [];
  const svg = icon(name);
  const live = LIVE_ICONS[key];
  if (live) {
    svg.dataset.row = key;
    if (live.part) svg.append(...icon(live.part).children);
    liveIcons.push({ svg, live });
    paintLead(svg, live);
  }
  return [svg];
}

/** The built icons that show their row's setting - see LIVE_ICONS. */
const liveIcons: { svg: SVGElement, live: LiveIcon }[] = [];

function paintLead(svg: SVGElement, live: LiveIcon) {
  const state = live.state();
  const name = live.swap?.[state];
  if (name) svg.querySelector('use')?.setAttribute('href', `assets/icons.svg#${name}`);
  else svg.style.setProperty('--state', String(state));
}

function buildControl(c: Control) {
    // SAFETY: BUILDERS is mapped over Control['type']; TypeScript can't follow the
    // index. An unhandled type draws nothing.
  const build = BUILDERS[c.type] as ((spec: Control) => HTMLElement) | undefined;
  return build?.(c);
}

const BUILDERS: { [K in Control['type']]: (c: Extract<Control, { type: K }>) => HTMLElement } = {
  text: buildText,
  check: buildCheck,
  range: buildRange,
  picker: buildPicker,
  buttons: buildButtons,
  slot: buildSlot,
  hint: buildHint,
};

/** The board's name. ui/sidebar.ts owns what typing in it does. */
function buildText(c: TextControl) {
  const input = make('input', c.className);
  input.type = 'text';
  if (c.id) input.id = c.id;
  if (c.maxlength) input.maxLength = c.maxlength;
  if (c.placeholder) input.placeholder = c.placeholder;
  if (c.ariaLabel) input.setAttribute('aria-label', c.ariaLabel);
  input.autocomplete = 'off';
  input.spellcheck = false;
  register(c, input, input, null);
  return input;
}

function buildCheck(c: CheckControl) {
  const label = make('label', 'check');
  const input = make('input');
  input.type = 'checkbox';
  if (c.id) input.id = c.id;
  label.append(...lead(c.id), input, document.createTextNode(' ' + c.label));
  const set = c.set;
  if (!c.external && set) input.addEventListener('change', () => set(input.checked));
  register(c, label, input, null);
  return label;
}

function buildRange(c: RangeControl) {
  // `silent` is a dial whose stops are named underneath rather than a value
  // worth printing (whimsy, quality) - plain label, no readout.
  const { label, head, out } = field(c.label, { out: !c.silent });
  head.prepend(...lead(c.id));
  if (c.fieldId) label.id = c.fieldId;
  if (out) out.id = `${c.id}-out`;

  const input = make('input');
  input.type = 'range';
  if (c.id) input.id = c.id;
  // Numbers in the table, strings on the element.
  if (c.min != null) input.min = String(c.min);
  if (c.max != null) input.max = String(c.max);
  if (c.step != null) input.step = String(c.step);
  if (c.value != null) input.value = String(c.value);
  label.append(input);

  if (c.stops?.length) {
    // `stopsId` where a stylesheet reaches for the row by name - the whimsy
    // stops are specimens of the three tiers, pinned by that id alone.
    const stops = fieldStops(c.stops, { id: c.stopsId || `${c.id}-stops` });
    input.setAttribute('aria-describedby', stops.id);
    label.append(stops);
  }

  const set = c.set;
  if (!c.external && set) {
    input.addEventListener('input', () => {
      writeOut(c, input, out);
      set(+input.value);
    });
  }
  const { reset } = c;
  if (reset != null) {
    // As a hand would move it, so an `external` row's own module hears it too.
    nameResets(head, input, reset + (c.unit || ''), () => {
      input.value = String(reset);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
  register(c, label, input, out);
  return label;
}

/**
 * A dropdown: a button and ui/menu.ts's panel, not a <select> (see PickerControl).
 * The value is `data-value`, and a `pick` event carries the choice out.
 */
function buildPicker(c: PickerControl) {
  const { label, head } = field(c.label);
  head.prepend(...lead(c.id));
  if (c.fieldId) label.id = c.fieldId;
  const btn = make('button', 'field-picker');
  btn.type = 'button';
  if (c.id) btn.id = c.id;
  btn.dataset.value = c.get?.() ?? '';
  const choose = (value: string) => {
    btn.dataset.value = value;
    paintPicker(btn);
    // The event, not a direct call, so this builder never learns what it
    // is picking. `external` controls have no `set` at all.
    btn.dispatchEvent(new CustomEvent('pick', { detail: value }));
    c.set?.(value);
  };
    // Rebuilt on each press: options() reads live context. menuButton() toggles.
  menuButton(btn, () => {
    const now = btn.dataset.value ?? '';
    const entries = (c.options?.(ctx()) || []).map(o => ({
      label: o.label,
            // Only a picker with swatches gets the chip column.
      swatchEnd: c.swatches ? c.swatches(o.value) : undefined,
      check: o.value === now,
      action: () => choose(o.value),
    }));
        // focus: true, since a press opened it.
    openAnchored(btn.getBoundingClientRect(), entries, { owner: btn, focus: true });
  });
    // ui/appearance-controls.ts fires `repaint` rather than importing this module,
    // which would cycle.
  btn.addEventListener('repaint', () => paintPicker(btn));
  paintPicker(btn);
  label.append(btn);
  // `null` for the input slot: a picker's value is an attribute this module
  // writes itself, not the <input>/<select> painting writes into.
  register(c, label, null, null);
  return label;
}

/** The schema entry of a built picker, by id. */
function pickerOf(el: HTMLElement): PickerControl | null {
  const hit = built.find(b => b.c.type === 'picker' && b.c.id && b.c.id === el.id);
  // SAFETY: the find() tested `type === 'picker'`, the discriminant, so
  // anything it answered is a PickerControl.
  return (hit?.c as PickerControl) ?? null;
}

/** Write a picker's face from its stored value: label and chips. */
function paintPicker(el: HTMLElement) {
  const c = pickerOf(el);
  if (!c) return;
  const value = el.dataset.value ?? '';
  const chosen = (c.options?.(ctx()) || []).find(o => o.value === value);
  el.replaceChildren();
  const name = make('span', 'field-picker-name');
  // A value the menu does not offer still has to read as something - see
  // `unlisted` in settings-schema.ts, and the palette's Custom.
  name.textContent = chosen?.label ?? c.unlisted?.(value) ?? '';
  el.append(name);
  const chips = c.swatches?.(value) ?? [];
  // The menu's own, so the row and the menu it opens match.
  if (chips.length) el.append(chip(chips, 'ctx-chip is-end'));
}

/** A row of buttons, answered by `data-cmd` in ui/sidebar.ts, except the paper
 *  pair (`data-orient`). */
function buildButtons(c: ButtonsControl) {
  const row = make('div', 'btn-row');
  if (c.id) row.id = c.id;
  if (c.group) row.setAttribute('role', 'group');
  if (c.ariaLabel) row.setAttribute('aria-label', c.ariaLabel);
  const nodes: HTMLElement[] = [];
  for (const b of c.buttons) {
    const btn = make('button', b.className);
    btn.type = 'button';
    if (b.id) btn.id = b.id;
    if (b.cmd) btn.dataset.cmd = b.cmd;
    if (b.orient) btn.dataset.orient = b.orient;
    // Stamped rather than looked up: the listener already has the element
    // and would otherwise need a second index by command name.
    if (b.closesPanel) btn.dataset.closesPanel = b.closesPanel === true ? '' : b.closesPanel;
    if (b.ariaPressed != null) btn.setAttribute('aria-pressed', b.ariaPressed);
    // A box of its own, so whatever renames the button leaves the icon be.
    const text = make('span', 'btn-label');
    btn.append(...(c.group ? [] : lead(b.cmd)), text);
    if (b.accel) {
      const keys = make('kbd');
      keys.textContent = b.accel;
      btn.append(keys);
    }
    // The app's name in the app's face, if this label says it. See
    // ui/wordmark.ts.
    setMarked(text, b.label);
    row.append(btn);
    nodes.push(btn);
  }
  register(c, row, null, null, nodes);
  return row;
}

/** An empty host another module fills - the face menus, the token sliders. */
function buildSlot(c: SlotControl) {
  const el = make('div', c.className);
  if (c.id) el.id = c.id;
  register(c, el, null, null);
  return el;
}

function buildHint(c: HintControl) {
  const p = make('p', 'hint');
  if (c.id) p.id = c.id;
  if (!c.tip) { register(c, p, null, null); return p; }

  /** A tip: a closed paragraph with a (?). Not <details>: the text goes under the
   *  whole row while the marker sits at its end. */
  const row = make('div', 'tip-row');
  const btn = make('button', 'tip-btn');
  btn.type = 'button';
  btn.textContent = '?';
  btn.title = c.tip;
  btn.setAttribute('aria-label', c.tip);
  btn.setAttribute('aria-expanded', 'false');
  if (c.id) btn.setAttribute('aria-controls', c.id);
  p.hidden = true;
  btn.addEventListener('click', () => {
    const open = p.hidden;
    p.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
  });
  row.append(btn, p);
    // Registered as a node, or paint()'s `when` would reopen it.
  register(c, btn, null, null, [p]);
  return row;
}

function register(
  c: Control, wrap: HTMLElement,
  input: HTMLInputElement | null,
  out: HTMLOutputElement | null,
  nodes: HTMLElement[] | null = null,
) {
    // `building` is set throughout buildSection(); the fallback is for tsc.
  built.push({ c, owner: building ?? { tab: '', controls: [] }, wrap, input, out, nodes });
}

function writeOut(c: RangeControl, input: HTMLInputElement, out: HTMLOutputElement | null) {
  if (out) out.textContent = input.value + (c.unit || '');
}

// --- Painting ---

/**
 * Push state back into the controls. External controls are read only for
 * visibility: their own module writes their value.
 */
export function paintPanel() {
  if (!built.length) return;
  const c = ctx();
  for (const entry of built) paintControl(entry, c);
  // Not in paintControl(), which leaves a slider in the hand and an external
  // row alone: the icon has to follow both.
  for (const { svg, live } of liveIcons) paintLead(svg, live);
    // After the rows are painted, so a box about to open measures current text.
  for (const r of reveals) {
    const wanted = r.rows.map(row => controlVisible(row.c, c));
    const shown = wanted.includes(true);
    // Left as they are in a box about to shut, or it would shut empty.
    if (shown) r.rows.forEach((row, i) => { row.node.hidden = !wanted[i]; });
    paintReveal(r, shown);
  }
  for (const spec of SECTIONS) {
    const el = spec.id ? sections.get(spec.id) : null;
    if (!el) continue;
    el.hidden = !sectionVisible(spec, c);
    // The heading greys with its rows, so an inert section reads as one
    // thing switched off, not a live title over dead controls.
    el.classList.toggle('is-inert', !!(c.patch && spec.needsBoard));
    paintFold(el);
  }
}

/** A fold with every row hidden hides too. Run after the controls are painted. */
function paintFold(section: HTMLElement) {
  for (const fold of section.children) {
    if (!(fold instanceof HTMLDetailsElement)) continue;
    let any = false;
    for (const row of foldBody(fold).children) {
      // The summary is the fold's own label, not one of its rows, so it
      // never keeps one open.
      if (row instanceof HTMLElement && row.tagName !== 'SUMMARY' && !row.hidden) any = true;
    }
    fold.hidden = !any;
  }
}

function paintControl({ c: spec, owner, wrap, input, out, nodes }: Built, c: Ctx) {
    // `ownVisibility` rows are shown by their owner; `reveal` rows by their box.
  if (!spec.ownVisibility && !spec.reveal) wrap.hidden = !controlVisible(spec, c);
    // `disabled`, not `pointer-events`, so a screen reader is told.
  const live = controlEnabled(spec, owner, c);
  wrap.classList.toggle('is-inert', !live);
  if (input) input.disabled = !live;
  // `nodes` is filled for a buttons row and for a tip - see register().
  if (spec.type === 'buttons' && nodes) {
    for (let i = 0; i < nodes.length; i++) {
      const b = spec.buttons[i];
      const node = nodes[i];
      if (node instanceof HTMLButtonElement) node.disabled = !live || !!b.idle?.(c);
      const shown = buttonVisible(b, c);
      if (typeof b.when === 'function' || !shown) node.hidden = !shown;
      if (typeof b.says === 'function') setMarked(node.querySelector('.btn-label') ?? node, b.says(c));
      if (typeof b.pressed === 'function') node.setAttribute('aria-pressed', String(b.pressed(c)));
      if (typeof b.title === 'function') node.title = b.title(c);
    }
    return;
  }
  if (spec.type === 'hint') {
    // A tip's wrap is its (?) button; the words go in the paragraph beside it.
    const into = nodes?.[0] ?? wrap;
    if (typeof spec.text === 'function') into.textContent = spec.text(c);
    return;
  }
  if (spec.type === 'picker') {
    const btn = wrap.querySelector<HTMLButtonElement>('.field-picker');
    if (!btn) return;
    btn.disabled = !live;
    // An external picker's owner writes its value (syncPaletteMode()).
    if (spec.external || typeof spec.get !== 'function') return;
    btn.dataset.value = spec.get();
    // The face follows the options as well as the value: Layout's list
    // changes with the layout.
    paintPicker(btn);
    return;
  }
  // The two kinds that carry a value to write back.
  if (spec.type !== 'check' && spec.type !== 'range') return;
  if (spec.external || typeof spec.get !== 'function' || !input) return;
  // Never into a range mid-drag: it fights the hand on it. Only focused, it follows an undo.
  if (spec.type === 'range' && input.matches(':active')) return;
  const value = spec.get();
  if (spec.type === 'check') input.checked = !!value;
  else { input.value = String(value); writeOut(spec, input, out); }
}

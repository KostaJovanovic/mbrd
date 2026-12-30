// Sidebar settings schema. Data only — no DOM, no document access.
// ui/panel.ts builds controls from this; get/set closures reach state.ts.
// `when` false → hidden (not disabled). `needsBoard` → greyed on /patch.
// `advanced` → inside the section fold. `external` → another module wires it.

import {
  board, bus, setSetting, setArrangement, selection, atTop, followsLook, setFollowsLook, isBenchBoard,
} from '../state.ts';


const selectionSize = () => selection.size;
const tourStops = () => board.tour.length;
import { ARRANGEMENTS, MOBILE_ARRANGEMENTS, SORTS, takesOrder } from '../arrange/arrangements.ts';
import { currentLens } from './board-view.ts';
import { canHost } from './live-host.ts';
import { offered } from './guest-rows.ts';
import { keepsBelowTitle, setMediaFit } from './board-actions.ts';
import { timelineShown, toggleTimeline } from './timeline-view.ts';
import { paletteSwatches } from './palettes.ts';
import { canDark, forcedDark, setDark, setForcedDark } from './scheme.ts';
import { itemBounds } from '../geometry.ts';
import { toUnits, formatLength, paperMm, PAPERS } from '../measure.ts';
import {
  QUALITY_LEVELS, quality, qualityLevel, setQualityLevel, setQualityOverride,
  SHARPNESS_STEPS, BUILD_STEPS,
} from '../quality.ts';
import { drawingEnabled } from '../canvas/pen.ts';
import { neutralShadows, setNeutralShadows } from './shade.ts';
import {
  chosenWallpaper, wallpaperMatched, matchWallpaper, setWallpaper, setWallpaperOpacity, wallpaperAllowed, wallpaperOpacity, DEFAULT_OPACITY,
} from './wallpaper.ts';
import { DEFAULT_SETTINGS } from '../board-model.ts';
import { DEFAULT_PALETTE_SOURCES } from '../board-schema.ts';
import { customNumber, pieceByName, tierSwitch } from './wallpaper-pieces.ts';
import { onHomeScreen } from './get-app.ts';
import { DEFAULT_WHIMSY, WHIMSY } from './look.ts';
import {
  wheelMode, setWheelMode, zoomReversed, setZoomReversed,
} from '../controls.ts';
import { canShareLink } from '../storage/cloud/provider.ts';
import { camel } from '../util.ts';
import { keepAll, setKeepAll, shelfProgress, syncedNow } from '../storage/cloud/sync.ts';
import { anyConnected, anyRemembered, cloudProviders } from '../storage/cloud/cloud.ts';
import { platform, isDesktop, updateOffer, autoUpdatesOn, setAutoUpdates, mcpSwitch, folderSwitch } from '../platform/platform.ts';
import { VISIONS, visionMode, visionSimulated, setVisionMode, setVisionSimulated } from './colour-vision.ts';
import type { UpdateOffer } from '../platform/platform.ts';

// ---------------------------------------------------------------------------
// What a control is
// ---------------------------------------------------------------------------

export type Ctx = {
  mobile: boolean,
  patch: boolean,
};

export type Option = { value: string, label: string };

/** The Update row's word for what the phone's updater offers. */
function updateWord(offer: UpdateOffer | null): string {
  if (offer?.state === 'downloading') return `Downloading ${Math.round(offer.progress * 100)}%`;
  if (offer?.state === 'failed') return 'Retry update';
  return 'Update';
}

export type ButtonSpec = {
  label: string,
  cmd?: string,
  id?: string,
  className?: string,
  orient?: string,
  // true → close panel on press. 'if-done' → close only when command resolves truthy.
  closesPanel?: boolean | 'if-done',
  ariaPressed?: string,
  pressed?: (ctx: Ctx) => boolean,
  title?: (ctx: Ctx) => string,
  /** False hides this one button; a row's `when` hides its neighbours too. */
  when?: (ctx: Ctx) => boolean,
  /** The label now, when it follows a state. `label` is what it is built with. */
  says?: (ctx: Ctx) => string,
  /** The keys that do the same, shown at the row's end. */
  accel?: string,
  /** True and the button shows but cannot be pressed. */
  idle?: (ctx: Ctx) => boolean,
};

/** The keys every control may carry, whatever kind it is. */
type Common = {
  id?: string,
  className?: string,
  /** False and the control is not on screen at all - absence, not disabling. */
  when?: (ctx: Ctx) => boolean,
  /** Greyed where there is no board (/patch). On a section it covers every
   *  control in it. */
  needsBoard?: true,
  /** Shown greyed: the look in force already decides it (Tilt cards at Harsh). */
  idle?: (ctx: Ctx) => boolean,
  /** Consecutive rows carrying this share one box that slides open and shut
   *  (slideBox(), ui/panel.ts), up while any of them is wanted. */
  reveal?: boolean,
  /** The same setting as a row in another tab: the S box lists only that one. */
  repeat?: true,
  /** Sinks the control into its section's one fold. */
  advanced?: boolean,
  /** Drawn after the section's fold, outside it, so it shows with the fold shut. */
  belowFold?: boolean,
  /** Another module owns the behaviour; this file only asks for the element. */
  external?: boolean,
  /** Its owner decides when it shows, for a reason this table does not know. */
  ownVisibility?: boolean,
};

/** The control kinds, one type each, so a `min` on a checkbox fails the typecheck. */
export type TextControl = Common & {
  type: 'text', maxlength?: number, placeholder?: string, ariaLabel?: string,
};
export type CheckControl = Common & {
  type: 'check', label: string, get?: () => boolean, set?: (value: boolean) => void,
};
export type RangeControl = Common & {
  type: 'range', label: string,
  min?: number, max?: number, step?: number, unit?: string, value?: number,
  /** Where a tap on the row's name puts it back. */
  reset?: number,
  /** A dial whose stops are named underneath rather than printed as a number. */
  silent?: boolean,
  stops?: readonly string[],
  stopsId?: string,
  fieldId?: string,
  get?: () => number,
  set?: (value: number) => void,
};
/**
 * Every dropdown in the panel: a button and ui/menu.ts's anchored panel, never
 * a native <select>, so all of them read as one app. `swatches` gives the
 * colours drawn at the end of an option's row; none is legal.
 */
export type PickerControl = Common & {
  type: 'picker', label: string, fieldId?: string,
  options?: (ctx: Ctx) => Option[],
  swatches?: (value: string) => string[],
  /** The word for a value no option names (the palette's Custom); without it
   *  the box draws empty. */
  unlisted?: (value: string) => string,
  get?: () => string,
  set?: (value: string) => void,
};
export type ButtonsControl = Common & {
  type: 'buttons', group?: boolean, ariaLabel?: string, buttons: ButtonSpec[],
};
export type SlotControl = Common & { type: 'slot' };
/**
 * A line of prose under a row, or with `tip` (its accessible name) a (?) at the
 * end of the row before it. Both must be on the same side of the fold, or the
 * tip pulls that row into it.
 */
export type HintControl = Common & {
  type: 'hint', text?: (ctx: Ctx) => string, tip?: string,
};
export type Control =
  | TextControl | CheckControl | RangeControl | PickerControl
  | ButtonsControl | SlotControl | HintControl;

/** One heading's worth of controls, and which tab it lives in. */
export type Section = {
  id?: string,
  tab: string,
  /** Built into the element with this id, a pop-up's, and not into the tab. */
  box?: string,
  /** Read out, and the S box's name for the section. Not drawn. */
  title?: string,
  /** The label on the section's one fold, and the id a stylesheet reaches it by. */
  fold?: string,
  foldId?: string,
  /** A titled section's fold label, where "Advanced" is the wrong word. `fold`
   *  cannot say it: that one means the whole section is the fold. */
  foldLabel?: string,
  when?: (ctx: Ctx) => boolean,
  /** Every control under this heading acts on a board. See Common.needsBoard. */
  needsBoard?: true,
  /** Where the panel stands in two columns (landscape.css), the second starts here. */
  column?: true,
  controls: Control[],
};

/** One Connect tile per configured provider, built once at load. Whether one is
 *  *connected* changes, so that is a `when`. */
const CONNECT_BUTTONS: ButtonSpec[] = cloudProviders().map(p => ({
  cmd: `connect-${p.id}`,
  className: 'cloud-tile',
  when: () => !p.signedIn(),
  label: `Connect ${p.label}`,
  says: () => `${p.remembered() ? 'Reconnect' : 'Connect'} ${p.label}`,
  title: () => `Sign in, so boards can be kept in your own ${p.label}`,
}));

/** The icon each row leads with, by control id, button command or `fold:` +
 *  section id. Few rows inside a fold have one. */
export const ICONS: Record<string, string> = {
  'install-update': 'i-download',
  save: 'i-save', saveAs: 'i-duplicate', new: 'i-plus', open: 'i-folder', library: 'i-boards', collaborate: 'i-people',
  'fold:name': 'i-share',
  arrangement: 'i-layout', 'arrange-by': 'i-arrange-by', spacing: 'i-spacing', 'opt-snap': 'i-snap', 'opt-mediafit': 'i-crop',
  'opt-below-title': 'i-below-title', rearrange: 'i-rearrange', nudgeBoard: 'i-nudge',
  'opt-timeline': 'i-timeline', 'tour-edit': 'i-tour', 'tour-start': 'i-tl-play',
  inventory: 'i-contents', collage: 'i-cut-out', 'add-style-tile': 'i-style-tile',
  'cloud-box': 'i-cloud',
  'connect-gdrive': 'i-cloud', 'cloud-sync': 'i-cloud', 'cloud-push': 'i-sync', 'opt-cloud-all': 'i-boards',
  'cloud-open': 'i-download', 'cloud-stop': 'i-close', 'share-link': 'i-link', 'shared-links': 'i-view-rows',
  'cloud-purge': 'i-delete', 'cloud-sign-out': 'i-log-out',

  'opt-same-look': 'i-link', 'opt-whimsy': 'i-wink', 'opt-tilt': 'i-tilt',
  'opt-palette': 'i-palette', 'opt-palette-sources': 'i-pictures',
  'opt-dark': 'i-moon', 'opt-wallpaper': 'i-picture', 'wallpaper-choose': 'i-flower',
  'wallpaper-remove': 'i-close', 'opt-wallpaper-tone': 'i-swatch', 'opt-wallpaper-match': 'i-swatch',
  'fold:appearance': 'i-sliders',
  'opt-grid': 'i-grid', 'opt-snap-look': 'i-snap', 'opt-axes': 'i-axes', 'opt-hud': 'i-readout',
  'opt-ruler': 'i-ruler', 'opt-web': 'i-connect', 'toggle-paper': 'i-paper',

  'opt-quality': 'i-gauge', 'fold:quality': 'i-sliders',
  'opt-vision': 'i-colours', 'opt-vision-sim': 'i-eye',
  'fold:app-icon': 'i-flower',
  'opt-wheel': 'i-mouse', 'opt-wheel-reverse': 'i-reverse',
  restart: 'i-reload', 'board-safe': 'i-shield', 'patch-notes': 'i-notes',
  'report-problem': 'i-flag', 'get-app': 'i-get-app', 'check-updates': 'i-download',
  'opt-auto-updates': 'i-sync', 'opt-board-folder': 'i-folder', 'opt-mcp': 'i-connect', 'copy-mcp-setup': 'i-duplicate', shortcuts: 'i-keyboard', 'fold:debug': 'i-bug',
  'debug-drawing': 'i-draw', 'spawn-tv': 'i-tv',
  'clear-data': 'i-delete',
};

/**
 * Rows whose icon shows the setting (paintLead(), ui/panel.ts). `swap` is a
 * drawing per state from 0; without it sidebar.css moves the one drawing by the
 * number. `part` is a second symbol laid over the first.
 */
export type LiveIcon = { state: () => number, swap?: readonly string[], part?: string };

/** The look on screen. A board with none of its own wears the last one used here,
 *  which only ui/appearance.ts knows, so main.ts hands that in. */
let wornLook = (): typeof board.settings.appearance => board.settings.appearance;
export function setWornLook(fn: typeof wornLook) { wornLook = fn; }
export const whimsyNow = () => wornLook().whimsy ?? DEFAULT_WHIMSY;
const darkNow = () => wornLook().dark === true;

export const LIVE_ICONS: Record<string, LiveIcon> = {
  'opt-quality': { state: () => QUALITY_LEVELS.findIndex(l => l.id === qualityLevel()), part: 'i-gauge-needle' },
  'opt-whimsy': { state: whimsyNow, swap: ['i-face-soft', 'i-wink', 'i-face-harsh'] },
  'opt-dark': { state: () => +darkNow(), swap: ['i-sun', 'i-moon'] },
  'opt-tilt': { state: () => +(board.settings.tilt !== false && whimsyNow() !== 2) },
  'opt-axes': { state: () => +board.settings.axes, swap: ['i-axes-off', 'i-axes'] },
  // The marks the grid draws, which are crosses at Harsh (harshGrid(), canvas/grid.ts).
  'opt-grid': { state: () => +(whimsyNow() === 2), swap: ['i-grid', 'i-grid-cross'] },
  // 0 to 1 along the row's own slider.
  spacing: { state: () => board.settings.spacing / 200, part: 'i-spacing-card' },
  'opt-snap': { state: () => +board.settings.snap, swap: ['i-snap', 'i-snap-on'] },
  'opt-snap-look': { state: () => +board.settings.snap, swap: ['i-snap', 'i-snap-on'] },
  'opt-web': { state: () => +(board.settings.web !== false), swap: ['i-connect-off', 'i-connect'] },
  'toggle-paper': { state: () => +board.settings.paperLandscape },
};

/** The three tabs, in order. The first is the one the panel always opens on. */
export const TABS = [
  { id: 'board',  label: 'Board' },
  { id: 'look',   label: 'Look' },
  // Labelled Settings; the id stays 'system', which the browser suite
  // addresses it by.
  { id: 'system', label: 'Settings' },
];

const desktop =(ctx: Ctx) => !ctx.mobile;
/** The wallpaper switch the whimsy dial's current tier reads (ui/wallpaper-pieces.ts). */
const wallpaperKey = () => tierSwitch(whimsyNow());
const wallpaperOn = () => { const key = wallpaperKey(); return wallpaperAllowed() && !!key && board.wallpaper[key]; };

/** Snap to grid is in two tabs: with Layout, and with the grid it snaps to. */
const snapRow = (id: string): CheckControl => ({
  id, type: 'check', label: 'Snap to grid', needsBoard: true, when: desktop,
  get: () => !!board.settings.snap,
  set: v => setSetting('snap', v),
});

/** The end of a folder's path, which is what fits the row: Documents\mbrd. */
const folderName = (path: string) => (path.match(/[^\\/]+[\\/]?/g) ?? []).slice(-2).join('');

/** The standard folder, the one picked if there is one, and the way to pick. */
function folderOptions(): Option[] {
  const now = folderSwitch();
  if (!now) return [];
  return [
    { value: 'standard', label: folderName(now.standard) },
    ...(now.folder === now.standard ? [] : [{ value: 'picked', label: folderName(now.folder) }]),
    { value: 'pick', label: 'Choose a folder…' },
  ];
}

/** The long side of the box round every item - the board's own extent. */
function spread() {
  const box = itemBounds(board.items);
  return box ? Math.max(box.x1 - box.x0, box.y1 - box.y0) : 0;
}

/** The sheet's size in board units, which makes a wrong scale obvious. */
function paperHint() {
  const s = board.settings;
  const mm = paperMm(s.paper, s.paperLandscape);
  // Only mention dragging while the corners answer it.
  const drag = s.paperResize
    ? ' Drag a corner to match it against the board - that is what sets the scale.'
    : '';
  return mm
    ? `${Math.round(toUnits(mm.w, s.scale))} × ${Math.round(toUnits(mm.h, s.scale))} px, centred on 0,0.${drag}`
    : '';
}

/** A sheet is up: every paper row but the button that raises it asks this. Never
 *  on Mobile, where setSetting refuses the sheet keys. */
const paperUp = (ctx: Ctx) => !ctx.mobile && board.settings.paperShow;

/** Every section, in tab order. The builder lifts `advanced` controls into one
 *  fold at the foot of their section. */
export const SECTIONS: Section[] = [
  // The Android updater's offer (MbrdUpdate.java), only while it has one: the
  // phone has no title bar for the button. The panel stays open so it can count.
  {
    id: 'update', tab: 'board',
    controls: [
      { type: 'buttons', when: () => !!updateOffer(), buttons: [
        { cmd: 'install-update', label: 'Update', className: 'primary',
          says: () => updateWord(updateOffer()),
          idle: () => updateOffer()?.state === 'downloading',
          title: () => updateOffer()?.note ?? '' },
      ] },
    ],
  },
  // --- Board -------------------------------------------------------------
  {
    id: 'name', tab: 'board', title: 'Board', foldLabel: 'Export', needsBoard: true,
    controls: [
      // A real input, empty when unnamed. ui/board-title.ts owns the typing.
      { id: 'board-title', type: 'text', external: true, className: 'board-title',
        maxlength: 32, placeholder: 'Untitled board', ariaLabel: 'Board name' },
      // Save As is the desktop's, where a board is a file. Merging boards is not
      // here: dropping a .mbrd asks (importFiles(), import/drop.ts).
      { type: 'buttons', buttons: [
        { cmd: 'save', label: 'Save', accel: 'Ctrl S', closesPanel: true },
        { cmd: 'saveAs', label: 'Save As…', when: isDesktop, closesPanel: true },
        { cmd: 'new', label: 'New', closesPanel: true },
        { cmd: 'open', label: 'Open', accel: 'Ctrl O', closesPanel: true },
        { cmd: 'library', label: 'Boards', closesPanel: true },
        // Other people on this board, or this device on theirs (ui/live-host.ts).
        { cmd: 'collaborate', label: 'Collaborate', closesPanel: true, when: canHost },
      ] },
      { type: 'buttons', advanced: true, buttons: [
        { cmd: 'export', label: 'Export .mbrd', closesPanel: true },
      ] },
      // Only where the engine can share a file; hidden rather than falling back to
      // a download. Share link, the other kind, is in the Cloud box.
      { type: 'buttons', advanced: true,
        when: () => typeof navigator !== 'undefined' && typeof navigator.canShare === 'function',
        buttons: [{ cmd: 'share', label: 'Send file', closesPanel: true }] },
      // Pictures of the board: image, PDF or SVG, picked in the box it opens
      // (ui/export-options.ts). `repeat`: the S box lists the three themselves (APP, ui/palette.ts).
      { type: 'buttons', advanced: true, repeat: true, buttons: [
        { cmd: 'export-menu', label: 'Export as…', closesPanel: true },
      ] },
      // For another app: JSON Canvas, which Obsidian reads.
      { type: 'buttons', advanced: true, buttons: [
        { cmd: 'export-canvas', label: 'Save as JSON Canvas', closesPanel: true,
          title: () => 'A .canvas file and its pictures, zipped, for Obsidian and other canvas apps' },
      ] },
      // The website only: in the apps every board is a file already.
      { type: 'buttons', advanced: true, when: () => !isDesktop(), buttons: [
        { cmd: 'transfer-all', label: 'Transfer all to app', closesPanel: true,
          title: () => 'One file with every board, your cut-outs and your settings. Open it in the mbrd app' },
      ] },
      // The website only, and not once it is on an iPhone's Home Screen.
      { type: 'buttons', belowFold: true, when: () => !isDesktop() && !onHomeScreen(), buttons: [
        { cmd: 'get-app', label: 'Get the app', closesPanel: true,
          title: () => 'mbrd for Windows, macOS, Linux and Android, and for an iPhone’s Home Screen' },
      ] },
    ],
  },
  // No Add section: adding things is the toolbar's.
  {
    id: 'arrange', tab: 'board', title: 'Arrange', column: true,
    controls: [
      // The board's three faces, one lit. On a phone this is the navigation. On
      // the canvas, Playlist opens the floating player, so Canvas stays lit.
      { type: 'buttons', group: true, ariaLabel: 'How the board is shown', buttons: [
        { id: 'view-canvas', cmd: 'canvas', label: 'Canvas', closesPanel: true,
          pressed: ctx => !ctx.mobile,
          title: () => 'The freeform board' },
        { id: 'view-feed', cmd: 'feed', label: 'Feed', closesPanel: true,
          pressed: ctx => ctx.mobile && currentLens() === 'feed',
          title: ctx => (ctx.mobile
            ? 'Back to the canvas'
            : 'Show everything on the board as a scrollable feed') },
        // Only once music has been on the board, or while it is the lit one.
        { id: 'view-playlist', cmd: 'playlist', label: 'Playlist', closesPanel: true,
          when: ctx => board.hadMusic || (ctx.mobile && currentLens() === 'playlist'),
          pressed: ctx => ctx.mobile && currentLens() === 'playlist',
          title: ctx => (ctx.mobile
            ? 'Back to the canvas'
            : 'Open the board’s audio as a player') },
      ] },
      // From here down rows need a board; the View row above does not, since it
      // is how a changelog reader leaves. Most are canvas only: the Feed packs
      // at a fixed gap with no grid.
      snapRow('opt-snap'),
      // On the grid only. The board's default; an item can override it.
      { id: 'opt-mediafit', type: 'check', label: 'Crop photos to the grid',
        needsBoard: true, when: ctx => desktop(ctx) && !!board.settings.snap,
        get: () => board.mediaFit !== 'contain',
        set: v => setMediaFit(v) },
      // Until flipped it follows whether the title card is anchored.
      { id: 'opt-below-title', type: 'check', label: 'Keep cards below the title card',
        needsBoard: true, when: ctx => desktop(ctx) && !board.titleHidden,
        get: () => keepsBelowTitle(),
        set: v => setSetting('belowTitle', v ? 'on' : 'off') },
      // Two catalogues: Mobile only orders what its column packer meets.
      { id: 'arrangement', type: 'picker', label: 'Layout', needsBoard: true,
        options: ctx => (ctx.mobile ? MOBILE_ARRANGEMENTS : ARRANGEMENTS)
          .map(a => ({ value: a.id, label: a.label })),
        get: () => board.arrangement,
        set: v => setArrangement(v) },
      { id: 'arrange-by', type: 'picker', label: 'Arrange by', needsBoard: true,
        when: ctx => desktop(ctx) && takesOrder(board.arrangement),
        options: () => SORTS.map(s => ({ value: s.id, label: s.label })),
        get: () => board.settings.arrangeBy,
        set: v => setSetting('arrangeBy', v) },
      // Edge-to-edge world px, used by the next Rearrange.
      { id: 'spacing', type: 'range', label: 'Spacing', needsBoard: true, when: desktop,
        min: 0, max: 200, step: 4, unit: 'px', reset: DEFAULT_SETTINGS.spacing,
        get: () => board.settings.spacing,
        set: v => setSetting('spacing', v) },
      { type: 'buttons', needsBoard: true, when: desktop,
        buttons: [{ cmd: 'rearrange', label: 'Rearrange everything', closesPanel: true },
          { cmd: 'nudgeBoard', label: 'Nudge board', closesPanel: true,
            title: () => 'Push overlapping cards apart, keeping where they are' }] },
    ],
  },

  // --- Other --------------------------------------------------------------
  // The tour, the Timeline and the board's contents: about this board, but not
  // its settings.
  {
    id: 'tour', tab: 'board', title: 'Other', needsBoard: true,
    controls: [
      // ui/timeline-view.ts ticks this when the bar goes up some other way: the
      // panel repaints on nothing the bar announces.
      { id: 'opt-timeline', type: 'check', label: 'Show timeline', when: () => offered('timeline'),
        get: () => timelineShown(),
        set: v => { if (v !== timelineShown()) toggleTimeline(); } },
      // All close the panel: the editor is on the board and hides the panel
      // anyway (:root.is-tour-edit, chrome.css). With no tour, only Create.
      { type: 'buttons', buttons: [
        { cmd: 'tour-edit', label: 'Create tour',
          closesPanel: true, when: () => !tourStops(),
          title: () => 'Number the cards on the board, in the order they are seen' },
        // Only a starting value: ui/tour-edit writes the attribute itself, since
        // opening the editor repaints no panel.
        { cmd: 'tour-edit', label: 'Edit the tour', ariaPressed: 'false',
          closesPanel: true, when: () => tourStops() > 0,
          title: () => 'Number the cards on the board, in the order they are seen' },
        { cmd: 'tour-start', label: 'Take the tour',
          closesPanel: true, when: () => tourStops() > 0,
          title: () => `${tourStops()} stops, in order` },
      ] },
      // The only way to Optimize from this panel: the sheet's footer offers it.
      { type: 'buttons', buttons: [
        { cmd: 'inventory', label: 'Board contents', closesPanel: true,
          title: () => 'Counts, weights and the heaviest files. A row takes you to the card' },
      ] },
      { type: 'buttons', buttons: [
        { cmd: 'collage', label: 'Collage letters', closesPanel: true },
        { cmd: 'add-style-tile', label: 'Add style tile', closesPanel: true,
          title: () => (selectionSize()
            ? 'The palette, the faces and the cards you have selected'
            : 'The palette, the faces and a few of the pictures') },
      ] },
    ],
  },

  // --- Cloud --------------------------------------------------------------
  //
  // Absent where the build has no cloud identifiers (storage/cloud/config.ts).
  // Guarded on the section, not each row: tests/settings-panel.test.js refuses
  // an empty heading. One row here; the rest is in the box it opens
  // (ui/cloud-box.ts), the three sections after it.
  {
    id: 'cloud', tab: 'board', title: 'Cloud', needsBoard: true, when: canShareLink,
    controls: [
      { type: 'buttons', buttons: [{ cmd: 'cloud-box', label: 'Cloud…', closesPanel: true }] },
    ],
  },
  {
    id: 'cloud-boards', tab: 'board', box: 'cloud-rows', title: 'Cloud boards', needsBoard: true, when: () => canShareLink() && offered('cloudBox'),
    controls: [
      // A tile per cloud not connected; until one is, the section is these alone.
      { type: 'buttons', when: () => cloudProviders().some(p => !p.signedIn()), buttons: CONNECT_BUTTONS },
      // Two rows never both present: not yet synced, or already synced. No status
      // line, because the panel repaints on nothing that would keep it current.
      { type: 'buttons', when: () => anyConnected() && !syncedNow(), buttons: [
        { cmd: 'cloud-sync', label: 'Save to cloud',
          title: () => 'Copy it to your connected account and keep it up to date' },
        { cmd: 'cloud-open', label: 'Load from cloud', closesPanel: true,
          title: () => 'Open a board this app has put in your account, from any machine' },
      ] },
      { type: 'buttons', when: () => anyConnected() && !!syncedNow(), buttons: [
        { cmd: 'cloud-push', label: 'Sync now',
          title: () => 'Send whatever has changed since the last sync' },
        { cmd: 'cloud-open', label: 'Load from cloud', closesPanel: true,
          title: () => 'Open a board this app has put in your account, from any machine' },
        // Leaves the stored copy where it is. See forgetSync().
        { cmd: 'cloud-stop', label: 'Stop syncing', says: () => (keepAll() ? 'Leave this board out' : 'Stop syncing'),
          title: () => 'Leaves the stored copy where it is; nothing is removed' },
      ] },
      // One board is left out from its menu in the board list, or above while open.
      { id: 'opt-cloud-all', type: 'check', label: 'Keep all boards in Drive', when: anyConnected,
        get: keepAll,
        set: v => {
          setKeepAll(v);
          if (v) bus.emit('cloud:look');
        } },
      { id: 'cloud-shelf', type: 'hint', when: () => anyConnected() && !!shelfProgress(),
        text: () => {
          const { at, total } = shelfProgress() ?? { at: 0, total: 0 };
          return `Sending your boards: ${at} of ${total}`;
        } },
    ],
  },
  {
    id: 'cloud-links', tab: 'board', box: 'cloud-rows', title: 'Cloud links', needsBoard: true,
    when: () => canShareLink() && anyConnected(),
    controls: [
      // A shared link is a separate copy, the board as it was when sent. Shared
      // links opens a menu over the box, so the box stays open.
      { type: 'buttons', buttons: [
        { cmd: 'share-link', label: 'Share link', closesPanel: true,
          title: () => 'Upload a copy and copy a link to it. Whoever you send it to needs no account' },
        { cmd: 'shared-links', label: 'Shared links',
          title: () => 'The links you have shared: copy one again, or stop sharing it' },
      ] },
    ],
  },
  // Up once the sign-in has run out too, since the account is still remembered:
  // on a shared machine Log out is wanted urgently.
  {
    id: 'cloud-account', tab: 'board', box: 'cloud-rows', title: 'Cloud account', needsBoard: true,
    when: () => canShareLink() && anyRemembered(),
    controls: [
      { type: 'buttons', buttons: [
        // Guarded on the account, not this board: it clears every board and shared
        // file mbrd put in that Drive. The warning is in cmds.cloudPurge's dialog.
        { cmd: 'cloud-purge', label: 'Remove all from Drive', className: 'danger', when: anyConnected,
          title: () => 'Move every board and shared file mbrd has put there to your Drive trash' },
        { cmd: 'cloud-sign-out', label: 'Log out',
          title: () => 'Forget the sign-in on this device. Nothing in your Drive is touched' },
      ] },
    ],
  },

  // --- Look --------------------------------------------------------------
  {
    id: 'appearance', tab: 'look', title: 'Appearance', foldId: 'appearance-advanced',
    controls: [
      // Only inside a nested board. Turning any dial unticks it (claimLook()).
      { id: 'opt-same-look', type: 'check', label: 'Same look as the board above',
        when: () => !atTop(), get: () => followsLook(), set: v => setFollowsLook(v) },
      // The whimsy axis, scrapbook to spec sheet. Wired by ui/appearance.ts.
      { id: 'opt-whimsy', type: 'range', label: 'Whimsy', external: true,
        min: 0, max: 2, step: 1, value: 1, silent: true,
        // The one stops row a stylesheet knows by name: each of the three is a
        // specimen of the tier it names, set in that tier's own face.
        stopsId: 'whimsy-stop-labels',
        stops: WHIMSY },
      // 'dynamic' (the board's own pictures) and 'custom' are DYNAMIC and CUSTOM in
      // ui/appearance-controls.ts; tests/settings-panel.test.js holds the strings
      // together.
      { id: 'opt-palette', type: 'picker', label: 'Palette', external: true,
        swatches: paletteSwatches,
        // Set from the Pigment row, dropped when a palette is picked.
        unlisted: value => (value === 'custom' ? 'Custom' : ''),
        options: () => [
          { value: 'dynamic', label: 'Dynamic' },
          { value: 'neutral', label: 'Neutral' },
          { value: 'papyrus', label: 'Papyrus' },
          { value: 'absinthe', label: 'Absinthe' },
          { value: 'tearose', label: 'Tea rose' },
          { value: 'orca', label: 'Orca' },
        ] },
      // How many pictures the palette reads. ui/appearance.ts hides it unless the
      // palette is Dynamic (hence `ownVisibility`), rewrites `max` from
      // MAX_SOURCES, and stores the last stop, "Every photo", as 0.
      { id: 'opt-palette-sources', type: 'range', label: 'Pictures used', needsBoard: true,
        external: true, ownVisibility: true, fieldId: 'palette-sources-field',
        min: 1, max: 25, step: 1, value: DEFAULT_PALETTE_SOURCES, reset: DEFAULT_PALETTE_SOURCES },
      // Saved in the board's look. Idle without color-mix() (ui/scheme.ts).
      { id: 'opt-dark', type: 'check', label: 'Dark theme', idle: () => !canDark(),
        get: darkNow, set: v => setDark(v) },
      // The pieces at the window's edges (ui/wallpaper.ts): a switch per whimsy
      // tier, on by default only at Softish. This row is the current tier's.
      { id: 'opt-wallpaper', type: 'check', label: 'Wallpaper graphics', when: wallpaperAllowed,
        get: wallpaperOn,
        set: v => { const key = wallpaperKey(); if (key) setWallpaper({ ...board.wallpaper, [key]: v }, v ? 'Wallpaper on' : 'Wallpaper off'); } },
      // The rest is about the pieces, so it slides away with them.
      { type: 'buttons', when: wallpaperOn, reveal: true, buttons: [
        { cmd: 'wallpaper-choose', label: 'Set wallpaper' },
        { cmd: 'wallpaper-remove', label: 'Remove this one', when: () => !!customNumber(chosenWallpaper()),
          title: () => 'Back to the pieces the palette picks' },
      ] },
      // There only while one of the board's own is on.
      { id: 'opt-wallpaper-tone', type: 'check', label: 'Tone it to the palette',
        when: () => wallpaperOn() && !!customNumber(chosenWallpaper()), reveal: true,
        get: () => board.wallpaper.tone,
        set: v => setWallpaper({ ...board.wallpaper, tone: v }, 'Tone wallpaper') },
      // A hand-picked piece: on, the board takes its family's colours.
      { id: 'opt-wallpaper-match', type: 'check', label: 'Colour the board to match', needsBoard: true,
        when: () => wallpaperOn() && !!pieceByName(chosenWallpaper()), reveal: true,
        get: () => wallpaperMatched(),
        set: v => matchWallpaper(v) },
      // The two face menus.
      { id: 'appearance-type', type: 'slot', advanced: true },
      // A phone cannot drop files, so it has its own wording.
      { id: 'type-hint', type: 'hint', advanced: true, tip: 'Adding your own typeface',
        text: ctx => (ctx.mobile
          ? 'Add your own face with Add, then Files: a .woff2, .ttf or .otf.'
          : 'Drop a .woff2, .ttf or .otf on the board to add your own face.') },
      // Dropped faces, filled and hidden by ui/fonts.ts.
      { id: 'appearance-fonts', type: 'slot', advanced: true },
      { id: 'appearance-vars', type: 'slot', advanced: true },
      { id: 'appearance-advanced-vars', type: 'slot', advanced: true },
      { type: 'buttons', advanced: true,
        buttons: [{ cmd: 'reset-appearance', label: 'Reset' }] },
    ],
  },
  {
    id: 'board-grid', tab: 'look', title: 'Board & grid', needsBoard: true, column: true,
    controls: [
      // All canvas only. Tilt is greyed at Harsh, which stands every card square
      // (quality.css).
      { id: 'opt-tilt', type: 'check', label: 'Tilt cards', when: desktop,
        idle: () => whimsyNow() === 2,
        get: () => board.settings.tilt !== false, set: v => setSetting('tilt', v) },
      { id: 'opt-grid', type: 'check', label: 'Show grid', when: desktop,
        get: () => !!board.settings.grid, set: v => setSetting('grid', v) },
      { ...snapRow('opt-snap-look'), repeat: true },
      { id: 'opt-axes', type: 'check', label: 'Show axes', when: desktop,
        get: () => !!board.settings.axes, set: v => setSetting('axes', v) },
      { id: 'opt-hud', type: 'check', label: 'Show readout', when: desktop,
        get: () => !!board.settings.hud, set: v => setSetting('hud', v) },
      // ui/scalebar.ts.
      { id: 'opt-ruler', type: 'check', label: 'Show ruler', when: desktop,
        get: () => !!board.settings.ruler, set: v => setSetting('ruler', v) },
      // Still `settings.web` in the file: older builds read that key.
      { id: 'opt-web', type: 'check', label: 'Show connections', when: desktop,
        get: () => board.settings.web !== false, set: v => setSetting('web', v) },
    ],
  },
  {
    // ui/app-icon.ts fills the slot. Per device.
    id: 'app-icon', tab: 'look', fold: 'App icon', foldId: 'app-icon-fold', needsBoard: true,
    controls: [{ id: 'app-icons', type: 'slot', advanced: true }],
  },

  // --- System ------------------------------------------------------------
  {
    // Per device, never in a .mbrd (quality.ts).
    id: 'quality', tab: 'system', title: 'Quality', foldLabel: 'More settings',
    controls: [
      { id: 'opt-quality', type: 'range', label: 'Quality',
        min: 0, max: 2, step: 1, silent: true,
        stops: QUALITY_LEVELS.map(l => l.label),
        get: () => QUALITY_LEVELS.findIndex(l => l.id === qualityLevel()),
        set: v => setQualityLevel(QUALITY_LEVELS[v]?.id) },
      // Each reads the resolved flag and writes an override that outranks the
      // dial until Reset.
      { id: 'q-motion', type: 'check', label: 'Animated GIFs', advanced: true,
        get: () => quality.motion, set: v => setQualityOverride('motion', v) },
      { id: 'q-shadows', type: 'check', label: 'Card shadows', advanced: true,
        get: () => quality.shadows, set: v => setQualityOverride('shadows', v) },
      { id: 'q-blur', type: 'check', label: 'Blurred backdrops', advanced: true,
        get: () => quality.blur, set: v => setQualityOverride('blur', v) },
      { id: 'q-anim', type: 'check', label: 'Animations', advanced: true,
        get: () => quality.anim, set: v => setQualityOverride('anim', v) },
      // "Paper texture" is the window-sized grain layer only.
      { id: 'q-grain', type: 'check', label: 'Paper texture', advanced: true,
        get: () => quality.grain, set: v => setQualityOverride('grain', v) },
      // Off: a photograph is drawn from its display copy at any zoom.
      { id: 'q-hires', type: 'check', label: 'Full-size photos when zoomed in', advanced: true,
        get: () => quality.hires, set: v => setQualityOverride('hires', v) },
      { id: 'q-sharpness', type: 'picker', label: 'Picture sharpness', advanced: true,
        options: () => SHARPNESS_STEPS.map(s => ({ value: String(s.px), label: s.label })),
        get: () => String(quality.sharpness),
        set: v => setQualityOverride('sharpness', +v) },
      { type: 'buttons', advanced: true,
        buttons: [{ cmd: 'reset-quality', label: 'Reset' }] },
    ],
  },
  {
    // Per device (ui/colour-vision.ts). Adapts the interface; the Debug fold's
    // "Show the board as" shows the board as that vision sees it.
    id: 'vision', tab: 'system', title: 'Colour vision',
    controls: [
      { id: 'opt-vision', type: 'picker', label: 'Colour vision',
        options: () => VISIONS.map(v => ({ value: v.value, label: v.label })),
        get: () => visionMode(), set: v => setVisionMode(v) },
    ],
  },
  {
    // The wheel is per device (controls.ts) and canvas only: the Feed has one axis.
    id: 'controls', tab: 'system', title: 'Controls',
    controls: [
      { id: 'opt-wheel', type: 'picker', label: 'Mouse wheel', when: desktop,
        options: () => [
          { value: 'zoom', label: 'Zooms the board' },
          { value: 'scroll', label: 'Pans the board, Ctrl zooms' },
          // For a wheel the app keeps taking for a touchpad - a hi-res one on
          // Linux, where the two send the same numbers (readWheel()).
          { value: 'zoom-all', label: 'Always zooms, touchpad too' },
        ],
        get: () => wheelMode(), set: v => setWheelMode(v) },
      // A trackpad pans and pinch-zooms whatever the wheel is set to (readWheel()).
      { id: 'opt-wheel-reverse', type: 'check', label: 'Reverse zoom direction', when: desktop,
        get: () => zoomReversed(), set: v => setZoomReversed(v) },
      // The list is a sheet of its own (ui/shortcuts.ts), too long for a panel.
      { type: 'buttons', buttons: [{ cmd: 'shortcuts', label: 'Shortcuts', accel: '?' }] },
    ],
  },
  {
    // About this copy of the app. Greyed on /patch, where nothing may touch what
    // the reader owns. The title is a getter because main.ts wires the shell
    // after this module loads.
    id: 'browser', tab: 'system', column: true, get title() { return isDesktop() ? 'This app' : 'This browser'; },
    needsBoard: true,
    controls: [
      // Stands in for pull-to-refresh, which is off since a swipe pans. Saves first.
      { type: 'buttons', buttons: [
        { cmd: 'restart', label: 'Reload mbrd', closesPanel: true,
          title: () => 'Save and load the page again' },
      ] },
      { type: 'buttons', buttons: [
        { cmd: 'board-safe', label: 'Is my work saved?',
          title: () => (isDesktop() ? 'Whether the board on screen is written to its file, and where boards are kept'
            : 'Whether the board on screen is kept in this browser, what would lose it, and the space it takes') },
      ] },
      // Kept by the shell (desktop/boards.ts).
      { id: 'opt-board-folder', type: 'picker', label: 'Boards folder', when: () => !!folderSwitch(),
        options: folderOptions,
        get: () => (folderSwitch()?.folder === folderSwitch()?.standard ? 'standard' : 'picked'),
        set: v => { if (v !== 'picked') folderSwitch()?.set(v === 'standard'); } },
      { type: 'buttons', buttons: [
        // Over the board (ui/site-page.ts).
        { cmd: 'patch-notes', label: 'Patch notes', closesPanel: true,
          title: () => 'Every version since the first. Your board is saved and waiting when you come back' },
      ] },
      // Nothing is sent: the details go on the clipboard (no telemetry).
      { type: 'buttons', buttons: [
        { cmd: 'report-problem', label: 'Report a problem',
          title: () => 'Copy the version, the browser and the last errors, then open the issues page to paste them into' },
      ] },
      { type: 'buttons', when: isDesktop, buttons: [
        // The answer appears elsewhere, differently per app, so the hint names no place.
        { cmd: 'check-updates', label: 'Check for updates', closesPanel: true,
          title: () => 'Ask for a newer mbrd. The answer comes back in a moment, and an update to install waits as a button' },
      ] },
      // The once-a-day check. Per device (platform.ts).
      { id: 'opt-auto-updates', type: 'check', label: 'Check for updates automatically', when: isDesktop,
        get: () => autoUpdatesOn(), set: v => setAutoUpdates(v) },
      // Off until somebody turns it on, and kept by the shell (desktop/mcp-link.ts).
      { id: 'opt-mcp', type: 'check', label: 'Let AI apps work on boards', when: () => !!mcpSwitch(),
        get: () => !!mcpSwitch()?.on, set: v => mcpSwitch()?.set(v) },
      { type: 'buttons', when: () => !!mcpSwitch()?.on, reveal: true, buttons: [
        { cmd: 'copy-mcp-setup', label: 'Copy AI setup',
          title: () => 'Paste it into the MCP settings of an AI app on this computer' },
      ] },
    ],
  },
  {
    // Development aids, folded and last.
    id: 'debug', tab: 'system', fold: 'Debug', foldId: 'debug-fold', needsBoard: true,
    controls: [
      { type: 'buttons', advanced: true, buttons: [
        // No `pressed`: cmds.debugGrips writes aria-pressed itself (also driven
        // by #grips and mbrd.debugGrips()).
        { cmd: 'debug-grips', label: 'Highlight resize grips', ariaPressed: 'false',
          closesPanel: true },
        // The frame profiler has no row: #perf reaches it.
        // perf/bench.ts.
        { cmd: 'run-benchmark', label: 'Run benchmark', closesPanel: true,
          title: () => 'About two minutes of preset zooms and pans, then a file of the timings' },
        // The benchmark's board to try by hand; on it, the way back.
        { cmd: 'bench-board', label: 'Open benchmark board', closesPanel: true,
          says: () => (isBenchBoard() ? 'Back to your board' : 'Open benchmark board'),
          title: () => (isBenchBoard()
            ? 'Leave the benchmark board for your own'
            : 'The benchmark\'s board of about 120 cards, to try by hand. Nothing on it is kept') },
        // Drawing is held back while unfinished (canvas/pen.ts).
        { cmd: 'debug-drawing', label: 'Enable drawing',
          pressed: () => drawingEnabled() },
        // On at once, whatever its clock says (tv.ts).
        { cmd: 'spawn-tv', label: 'Spawn TV', closesPanel: true },
      ] },
      // Paper. Dragging the sheet's corners is how settings.scale gets set.
      // Desktop only: setSetting() refuses the sheet keys on Mobile.
      { id: 'paper-show', type: 'buttons', advanced: true, when: desktop, buttons: [
        { cmd: 'toggle-paper', label: 'Show paper',
          says: () => (board.settings.paperShow ? 'Hide paper' : 'Show paper') },
      ] },
      { id: 'opt-paper', type: 'picker', label: 'Paper outline', advanced: true, when: paperUp, reveal: true,
        options: () => PAPERS.map(p => ({ value: p.id, label: p.label })),
        get: () => board.settings.paper, set: v => setSetting('paper', v) },
      { id: 'paper-orient', type: 'buttons', advanced: true, when: paperUp, reveal: true,
        ariaLabel: 'Paper orientation', group: true,
        buttons: [
          { orient: 'portrait', label: 'Portrait',
            pressed: () => !board.settings.paperLandscape },
          { orient: 'landscape', label: 'Landscape',
            pressed: () => !!board.settings.paperLandscape },
        ] },
      // Off by default: dragging the corners changes the whole board's scale.
      { id: 'opt-paper-resize', type: 'check', label: 'Resize by its corners',
        advanced: true, when: paperUp, reveal: true,
        get: () => !!board.settings.paperResize, set: v => setSetting('paperResize', v) },
      { id: 'paper-hint', type: 'hint', advanced: true, when: paperUp, reveal: true, text: paperHint },
      { id: 'opt-units', type: 'picker', label: 'Units', advanced: true, when: paperUp, reveal: true,
        options: () => [
          { value: 'metric', label: 'Millimetres, centimetres, metres' },
          { value: 'imperial', label: 'Inches and feet' },
        ],
        get: () => board.settings.units, set: v => setSetting('units', v) },
      // Settings are not on the undo stack, so a lost scale needs a way back.
      { type: 'buttons', advanced: true, when: paperUp, reveal: true, buttons: [
        // Not "Reset size": the item menu's row of that name does something else.
        { cmd: 'reset-scale', label: 'Reset scale' },
      ] },
      { id: 'scale-hint', type: 'hint', advanced: true, when: paperUp, reveal: true,
        text: () => (board.items.length
          ? `Everything on this board fits in ${formatLength(spread(), board.settings.scale, board.settings.units)}.`
          : 'Drop something in, then measure the board from it.') },
      // ui/colour-vision.ts, per device.
      { id: 'opt-vision-sim', type: 'picker', label: 'Show the board as', advanced: true,
        options: () => VISIONS.map(v => ({ value: v.value, label: v.value ? `Seen with ${v.label.toLowerCase()}` : v.label })),
        get: () => visionSimulated(), set: v => setVisionSimulated(v) },
      // A trade: fewer per frame is a smoother zoom and a slower fill-in. The
      // Quality section's Reset clears it.
      { id: 'q-build', type: 'picker', label: 'Cards built per frame', advanced: true,
        options: () => BUILD_STEPS.map(s => ({ value: String(s.n), label: s.label })),
        get: () => String(quality.build),
        set: v => setQualityOverride('build', +v) },
      // Every board dark, whatever it says itself, and none of them changed (ui/scheme.ts).
      { id: 'opt-force-dark', type: 'picker', label: 'Force dark mode', advanced: true, idle: () => !canDark(),
        options: () => [
          { value: 'off', label: 'Off' },
          { value: 'on', label: 'On' },
          { value: 'amoled', label: 'AMOLED' },
        ],
        get: () => forcedDark(), set: v => setForcedDark(v) },
      // To judge the palette-tinted shadows against (ui/shade.ts).
      { id: 'opt-neutral-shadows', type: 'check', label: 'Black shadows', advanced: true,
        get: () => neutralShadows(),
        set: v => setNeutralShadows(v) },
      { id: 'opt-wallpaper-opacity', type: 'range', label: 'Wallpaper opacity', advanced: true, when: wallpaperAllowed,
        min: 0, max: 100, step: 5, unit: '%', reset: DEFAULT_OPACITY,
        get: () => wallpaperOpacity(),
        set: v => setWallpaperOpacity(v) },
      // A readout as a button: the panel repaints on nothing that would keep a
      // live number current. It answers in a toast and the console.
      { type: 'buttons', advanced: true, buttons: [
        { cmd: 'history-state', label: 'How much can be undone' },
      ] },
      { type: 'buttons', advanced: true, when: () => !!platform.files.openData, buttons: [
        { cmd: 'open-data', label: 'Show in folder',
          title: () => 'Open the folder where this app keeps its data' },
      ] },
      // Outside the fold, so always last; three presses arm it (armClear).
      { type: 'buttons', belowFold: true, buttons: [
        { cmd: 'clear-data', label: 'Clear everything', className: 'danger', closesPanel: 'if-done' },
      ] },
    ],
  },
];

/** Whether a control belongs on screen in this layout mode. */
export const controlVisible = (c: Control, ctx: Ctx) =>
  (typeof c.when === 'function' ? !!c.when(ctx) : true)
  && (c.type !== 'buttons' || c.buttons.some(allowed));

/** A guest has no row for what is not theirs to do (ui/guest-rows.ts). */
const allowed = (b: ButtonSpec) => !b.cmd || offered(camel(b.cmd));
export const buttonVisible = (b: ButtonSpec, ctx: Ctx) => allowed(b) && (!b.when || b.when(ctx));

/** Whether a control may be touched: not one needing a board on /patch, and not
 *  an idle one. */
export const controlEnabled = (c: Control, section: Section, ctx: Ctx) =>
  !(ctx.patch && (c.needsBoard || section.needsBoard)) && !c.idle?.(ctx);

/** A section with every control hidden comes down with them. */
export function sectionVisible(section: Section, ctx: Ctx) {
  if (typeof section.when === 'function' && !section.when(ctx)) return false;
  return section.controls.some(c => controlVisible(c, ctx));
}


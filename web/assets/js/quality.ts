// Rendering quality: Light, Balanced, Full, with per-flag overrides. In
// localStorage, not the .mbrd, as it is about the device. Pure; canvas/* reads
// `quality`, ui/quality.ts writes it.

import { reportCaught } from './errors.ts';
import { readPrefJSON, writePref } from './prefs.ts';
import { hasOwn, isRecord } from './util.ts';

const PREF = 'mbrd.quality';

/** The three stops, and the eight flags they resolve to. */
export type QualityLevel = 'light' | 'balanced' | 'full';

export type QualityFlags = {
  motion: boolean,
  shadows: boolean,
  blur: boolean,
  anim: boolean,
  grain: boolean,
  hires: boolean,
  sharpness: number,
  build: number,
};

export type QualityKey = keyof QualityFlags;

/** The stops, low to high. The index is what the slider in the panel moves. */
export const QUALITY_LEVELS: { id: QualityLevel, label: string }[] = [
  { id: 'light', label: 'Light' },
  { id: 'balanced', label: 'Balanced' },
  { id: 'full', label: 'Full' },
];

/** Long edge of a display copy (see canvas/display.ts). Floor is 1024 — below
 *  that a zoomed card is a visible 2x upscale. Multiples of 128. */
export const SHARPNESS_STEPS = [
  { px: 1280, label: 'Crisp' },
  { px: 1152, label: 'Middle' },
  { px: 1024, label: 'Soft' },
];

/** Cards built per frame (BUILD_BUDGET in canvas/items.ts). Smaller = smoother zoom, slower fill. */
export const BUILD_STEPS = [
  { n: 12, label: '12 (fills in fastest)' },
  { n: 8, label: '8' },
  { n: 4, label: '4 (smoothest)' },
];

// Balanced changes only what is invisible at rest; Light visibly trades looks
// for speed. The two costliest on a phone, both off at Light:
//   grain  a window-sized blended layer, a full repaint every pan frame.
//   hires  the swap to the original: ~48 MB decoded, blank until it lands.
const PRESETS = {
  full: { motion: true, shadows: true, blur: true, anim: true, grain: true, hires: true, sharpness: 1280, build: 12 },
  balanced: { motion: true, shadows: true, blur: false, anim: true, grain: true, hires: true, sharpness: 1152, build: 8 },
  light: { motion: false, shadows: false, blur: false, anim: false, grain: false, hires: false, sharpness: 1024, build: 4 },
} satisfies Record<QualityLevel, QualityFlags>;

const DEFAULT_LEVEL: QualityLevel = 'full';
// SAFETY: `satisfies` above guarantees these are the six QualityFlags keys.
const KEYS = Object.keys(PRESETS.full) as QualityKey[];

/** Guard against arbitrary localStorage strings (including "__proto__"). */
const isLevel = (v: unknown): v is QualityLevel =>
  typeof v === 'string' && hasOwn(PRESETS, v);

/** Whether a string names one of the eight flags. */
const isKey = (v: unknown): v is QualityKey => KEYS.some(k => k === v);

let level: QualityLevel = DEFAULT_LEVEL;
let overrides: Partial<QualityFlags> = {};

/** Resolved flags, mutated in place — readers import once at module load. */
export const quality: QualityFlags = { ...PRESETS[DEFAULT_LEVEL] };

const listeners = new Set<(flags: QualityFlags) => void>();

/** Which stop the dial is on. */
export const qualityLevel = () => level;

/** The flags the current stop asks for, before any override. */
export const qualityPreset = (id: unknown = level): QualityFlags => ({ ...(isLevel(id) ? PRESETS[id] : PRESETS[DEFAULT_LEVEL]) });

/** Whether a flag has been pinned by hand rather than left to the dial. */
export const qualityOverridden = (key: string) => key in overrides;

/** Generic single-key write — avoids the union-key type collapse tsc would hit. */
function writeFlag<K extends QualityKey>(into: Partial<QualityFlags>, key: K, value: QualityFlags[K]) {
  into[key] = value;
}

function resolve() {
  const preset = isLevel(level) ? PRESETS[level] : PRESETS[DEFAULT_LEVEL];
  for (const key of KEYS) {
    // Non-null: cleanOverrides only writes type-checked values.
    writeFlag(quality, key, key in overrides ? overrides[key]! : preset[key]);
  }
}

function announce() {
  for (const fn of listeners) {
    // One that throws does not stop the rest hearing of the change.
    try { fn(quality); } catch (err) { reportCaught(err, 'a quality change'); }
  }
}

function persist() {
  // Even the default is written — "chose Full" and "never visited" must round-trip the same.
  writePref(PREF, JSON.stringify({ level, over: overrides }));
}

/** Read the saved setting. Called once, by ui/quality.ts, after boot. */
export function initQuality(stored: unknown = readPrefJSON(PREF)) {
  const saved: Record<string, unknown> = isRecord(stored) ? stored : {};
  // hasOwn guard — "__proto__" would resolve truthy via the prototype.
  level = isLevel(saved.level) ? saved.level : DEFAULT_LEVEL;
  overrides = cleanOverrides(saved.over);
  resolve();
  announce();
  return quality;
}

/** Sanitise overrides from localStorage — a string where a number belongs would
 *  silently break the BUILD_BUDGET comparison. */
function cleanOverrides(from: unknown): Partial<QualityFlags> {
  const out: Partial<QualityFlags> = {};
  if (!isRecord(from)) return out;
  for (const key of KEYS) {
    if (!(key in from)) continue;
    const value = from[key];
    const want = typeof PRESETS.full[key];
    if (typeof value !== want) continue;
    if (want === 'number' && !Number.isFinite(value)) continue;
    if (key === 'sharpness' && !SHARPNESS_STEPS.some(s => s.px === value)) continue;
    if (key === 'build' && !BUILD_STEPS.some(s => s.n === value)) continue;
    // SAFETY: typeof check above matches; tsc can't follow the computed type name.
    writeFlag(out, key, value as QualityFlags[typeof key]);
  }
  return out;
}

/** Move the dial. All overrides are dropped so the stop means what it says. */
export function setQualityLevel(id: unknown) {
  if (!isLevel(id) || id === level) return quality;
  level = id;
  overrides = {};
  resolve();
  persist();
  announce();
  return quality;
}

/** Pin one flag by hand. It outranks the dial until the dial moves again. */
export function setQualityOverride(key: string, value: unknown) {
  if (!isKey(key)) return quality;
  const clean = cleanOverrides({ [key]: value });
  if (!(key in clean)) return quality;
  if (quality[key] === clean[key] && key in overrides) return quality;
  // Non-null: `key in clean` just passed.
  writeFlag(overrides, key, clean[key]!);
  resolve();
  persist();
  announce();
  return quality;
}

/** Hand every flag back to the dial. */
export function clearQualityOverrides() {
  if (!Object.keys(overrides).length) return quality;
  overrides = {};
  resolve();
  persist();
  announce();
  return quality;
}

/** Called on every change, with the resolved flags. Returns an unsubscribe. */
export function onQuality(fn: (flags: QualityFlags) => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

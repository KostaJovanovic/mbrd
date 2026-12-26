// Real-world measurements from one number, `settings.scale` (world units per
// millimetre); `settings.units` only picks names, never geometry. Pure, at the
// bottom of the layering.

/** The one hard fact in this file. Everything imperial is derived from it. */
export const MM_PER_INCH = 25.4;
const MM_PER_FOOT = MM_PER_INCH * 12;

/** CSS's inch, 96 px by the spec: a unit conversion, not a measurement of any
 *  screen. */
export const PX_PER_INCH = 96;

/** The default scale: A4's long side is 1325 board units, about 18% over life
 *  size at 100% zoom. A chosen number; everything goes through toMm(). */
const A4_LONG_MM = 297;        // and the short side is 210 - see PAPERS below
const A4_LONG_UNITS = 1325;
export const DEFAULT_SCALE = A4_LONG_UNITS / A4_LONG_MM;

/** Wide guard rails against a hand-edited file turning readouts into Infinity.
 *  Lattice legibility is MIN_PX in canvas/grid.ts. */
export const MIN_SCALE = 0.001;   // 1 unit = 1 metre
export const MAX_SCALE = 1000;    // 1000 units = 1 millimetre

// `unknown` in, a scale out. This is the door a hand-edited file comes through
// - board-schema.ts hands it whatever `settings.scale` held - so the coercion
// is the function's job rather than the caller's, and every non-number lands on
// the default the same way a wild number does.
export const clampScale = (n: unknown) => {
  const v = Number(n);
  return Number.isFinite(v) && v > 0 ? Math.min(Math.max(v, MIN_SCALE), MAX_SCALE) : DEFAULT_SCALE;
};

/** World units -> millimetres, and back. The only two conversions that exist. */
export const toMm = (units: number, scale: unknown) => units / clampScale(scale);
export const toUnits = (mm: number, scale: unknown) => mm * clampScale(scale);

/** A length as said: mm under a centimetre, m past a metre, cm between. At most
 *  three significant figures, trailing zeros dropped. */
export function formatMm(mm: number, system = 'metric') {
  const { value, unit } = partsMm(mm, system);
  return `${value} ${unit}`;
}

/** Value and unit apart, so formatSize() compares units without re-parsing
 *  ("4 ft 3 in"). */
function partsMm(mm: number, system: string) {
  const { value, unit } = system === 'imperial' ? imperial(Math.abs(mm)) : metric(Math.abs(mm));
  // Asked of the rounded value: a hair under zero prints as "0", never "-0".
  return { value: mm < 0 && value !== '0' ? '-' + value : value, unit };
}

function metric(mm: number) {
  if (mm < 10) return { value: trim(mm, mm < 1 ? 2 : 1), unit: 'mm' };
  if (mm < 1000) return { value: trim(mm / 10, mm < 100 ? 2 : 1), unit: 'cm' };
  return { value: trim(mm / 1000, mm < 10000 ? 2 : 1), unit: 'm' };
}

/** Feet and inches ("4 ft 3 in"), a zero part dropped. */
function imperial(mm: number) {
  // Round before choosing the shape: 304.8 mm divides back to 11.999... inches
  // and would print as "12 in".
  const places = mm < MM_PER_INCH ? 3 : 2;
  const shown = Number((mm / MM_PER_INCH).toFixed(places));
  if (shown < 12) return { value: String(shown), unit: 'in' };
  const feet = Math.floor(shown / 12);
  const rest = Number((shown - feet * 12).toFixed(1));
  // And the remainder can round up to a full twelve on its own, for the same
  // reason and with the same answer: carry it.
  if (rest >= 12) return { value: String(feet + 1), unit: 'ft' };
  // The compound form keeps its trailing unit as the `unit` field, so two
  // feet-and-inches lengths that share it collapse the way two centimetres do.
  return rest ? { value: `${feet} ft ${rest}`, unit: 'in' } : { value: String(feet), unit: 'ft' };
}

/** Fixed to `places`, then stripped of the zeros that adds. */
function trim(n: number, places: number) {
  return String(Number(n.toFixed(places)));
}

/** A length in world units, written for a person. The everyday entry point. */
export const formatLength = (units: number, scale: unknown, system?: string) =>
  formatMm(toMm(units, scale), system);

/** "32 x 24 cm" - an item's real size, the pair sharing one unit name. */
export function formatSize(w: number, h: number, scale: unknown, system?: string) {
  const a = partsMm(toMm(w, scale), system ?? 'metric');
  const b = partsMm(toMm(h, scale), system ?? 'metric');
  // Said once when both halves agree on it, which is nearly always. When they
  // do not - a 9 mm by 4 cm sliver - both keep their own rather than one being
  // converted into a unit that reads badly for it. Compared as unit fields, not
  // recovered from the printed text: see partsMm().
  return a.unit === b.unit
    ? `${a.value} × ${b.value} ${b.unit}`
    : `${a.value} ${a.unit} × ${b.value} ${b.unit}`;
}

/** The scale that makes `units` measure `mm` (calibrate from a known object). */
export const scaleFrom = (units: number, mm: number) =>
  clampScale(mm > 0 && units > 0 ? units / mm : DEFAULT_SCALE);

// ---------------------------------------------------------------------------
// Standard sheets
// ---------------------------------------------------------------------------

/** Sheet sizes, portrait, in mm (paperMm() turns them). Read by the renderer,
 *  the menu and the loader. The North American ones are exact inch conversions. */
export const PAPERS: { id: string, label: string, mm: [number, number] }[] = [
  { id: 'a0', label: 'A0', mm: [841, 1189] },
  { id: 'a1', label: 'A1', mm: [594, 841] },
  { id: 'a2', label: 'A2', mm: [420, 594] },
  { id: 'a3', label: 'A3', mm: [297, 420] },
  { id: 'a4', label: 'A4', mm: [210, 297] },
  { id: 'a5', label: 'A5', mm: [148, 210] },
  { id: 'a6', label: 'A6', mm: [105, 148] },
  { id: 'letter', label: 'Letter', mm: [215.9, 279.4] },   // 8.5 x 11 in
  { id: 'legal', label: 'Legal', mm: [215.9, 355.6] },     // 8.5 x 14 in
  { id: 'tabloid', label: 'Tabloid', mm: [279.4, 431.8] }, // 11 x 17 in
];

/** One sheet as { w, h, label } in mm, or null for '' or an unknown id. */
export function paperMm(id: string, landscape = false) {
  const sheet = PAPERS.find(p => p.id === id);
  if (!sheet) return null;
  const [w, h] = sheet.mm;
  return landscape ? { w: h, h: w, label: sheet.label } : { w, h, label: sheet.label };
}

/** Scale-bar steps in mm: 1-2-5 per decade; imperial has its own ladder of
 *  tape-measure marks. */
const METRIC_STEPS = [1, 2, 5];
const IMPERIAL_MM = [
  MM_PER_INCH / 4, MM_PER_INCH / 2, MM_PER_INCH, MM_PER_INCH * 3, MM_PER_INCH * 6,
  MM_PER_FOOT, MM_PER_FOOT * 3, MM_PER_FOOT * 10, MM_PER_FOOT * 30, MM_PER_FOOT * 100,
  MM_PER_FOOT * 300, MM_PER_FOOT * 1000,
];

/** The longest round length that fits `maxPx`, as { mm, px }; null when even
 *  the smallest overflows, and the caller hides the bar. */
export function scaleStep(pxPerMm: number, maxPx: number, system = 'metric') {
  if (!(pxPerMm > 0) || !(maxPx > 0)) return null;
  const ladder = system === 'imperial'
    ? IMPERIAL_MM
    : decades(maxPx / pxPerMm);
  let best: { mm: number, px: number } | null = null;
  for (const mm of ladder) {
    const px = mm * pxPerMm;
    if (px > maxPx) break;
    best = { mm, px };
  }
  return best;
}

/**
 * The metric ladder, generated rather than listed, because it has no top and no
 * bottom: a board can be measured in tenths of a millimetre or in kilometres and
 * both want the same 1-2-5 rungs. Built up to the largest length that could fit,
 * so scaleStep() above walks it in order and stops at the first overflow.
 */
function decades(maxMm: number) {
  const out: number[] = [];
  // Bounded: a non-finite maxMm would loop for ever.
  const raw = Math.ceil(Math.log10(Math.max(maxMm, 1)));
  const top = Number.isFinite(raw) ? Math.max(1, Math.min(24, raw)) : 1;
  for (let e = -2; e <= top; e++) {
    const unit = Math.pow(10, e);
    for (const s of METRIC_STEPS) out.push(s * unit);
  }
  return out;
}

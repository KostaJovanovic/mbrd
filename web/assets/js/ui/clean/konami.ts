// The two ways into the hidden game as pure matchers: the konami code (fed by
// canvas/input.ts) and seven taps on the wordmark for phones. State lives in the
// closure; each returns true on the completing press.

/** Up up down down left right left right B A. `e.key`, not `e.code`. */
export const KONAMI = [
  'ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown',
  'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight',
  'b', 'a',
] as const;

/** A matcher over `e.key`, with no timeout between presses. */
export function konamiMatcher() {
  // Compare the last ten keys: rewinding a position gets a third ArrowUp wrong.
  const seen: string[] = [];
  return function feed(key: string): boolean {
    // Shift or caps lock must not break the two letters.
    seen.push(key.length === 1 ? key.toLowerCase() : key);
    if (seen.length > KONAMI.length) seen.shift();
    if (seen.length < KONAMI.length) return false;
    if (!KONAMI.every((want, i) => seen[i] === want)) return false;
    seen.length = 0;
    return true;
  };
}

// ---- the tap ----

/** Taps that open it. */
export const TAPS = 7;

/** The whole run has to fit in this. */
export const TAP_SPAN_MS = 3000;

/** And no two taps may be further apart: the span alone lets old taps carry
 *  over, the gap alone lets slow tapping get there. */
export const TAP_GAP_MS = 600;

/** Seven quick taps, fed `performance.now()` by the wordmark's click. */
export function tapMatcher() {
  let first = 0;
  let last = 0;
  let n = 0;
  return function tap(now: number): boolean {
    if (!n || now - last > TAP_GAP_MS || now - first > TAP_SPAN_MS) {
      first = now;
      n = 0;
    }
    last = now;
    n++;
    if (n < TAPS) return false;
    n = 0;
    return true;
  };
}

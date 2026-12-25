// Read palette swatches from the stylesheet that defines them.
// Broken out of appearance-controls.ts to avoid a cycle through
// settings-schema → panel → appearance-controls.
// Imports nothing; touches document only when called.

/** In place of the three: one chip with a question mark, no colours yet. */
export const UNKNOWN = '?';

/** Three shades of the one colour, so every chip is the palette's own. */
const shades = (colour: string) => [
  `color-mix(in srgb, ${colour} 40%, #fff)`, colour, `color-mix(in srgb, ${colour} 60%, #000)`,
];

// Swatch colours for one palette value. Walks cssRules rather than
// getComputedStyle so Papyrus reads the sheet, not Dynamic's inline overrides.
// Empty return is valid (draws label with no chips). Cross-origin sheets
// are caught and skipped.
export function paletteSwatches(value: string): string[] {
  const root = document.documentElement;
  if (value === 'dynamic' || value === 'custom') {
    // Colours of the board's own, inline on :root. Dynamic's are not known until
    // they have been taken from the pictures; until then the board is Neutral.
    const own = root.style.getPropertyValue('--accent').trim();
    const worn = document.getElementById('opt-palette')?.dataset.value === value;
    return own && worn ? shades(own) : [UNKNOWN];
  }
  // Neutral is its greys, not the blue of its buttons.
  const token = value === 'neutral' ? '--ink-3' : '--accent';
  // Papyrus is the bare :root, so no block carries its name.
  const palette = value === 'papyrus' ? '' : `[data-palette="${value}"]`;
  // Match the whimsy tier so chips reflect the dressed palette, not mid-tier.
  // Read off the attribute to avoid importing the look model (cycle).
  const tier = root.dataset.whimsy || '1';
  const selectors = new Set([`:root${palette}`, `:root[data-whimsy="${tier}"]${palette}`]);
  // In the dark, the twins in tokens.css 3c as well, which come after and so win.
  if (root.dataset.scheme === 'dark') {
    const dark = ':root[data-scheme="dark"]';
    selectors.add(dark + palette);
    if (tier !== '1') selectors.add(`${dark}[data-whimsy="${tier}"]${palette}`);
  }
  let found = '';
  for (const sheet of document.styleSheets) {
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch { continue; }
    for (const rule of rules) {
      // Later rules overwrite earlier — mirrors the cascade, no second pass needed.
      if (rule instanceof CSSStyleRule && selectors.has(rule.selectorText)) {
        found = rule.style.getPropertyValue(token).trim() || found;
      }
    }
  }
  return found ? shades(found) : [];
}

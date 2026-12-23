# Sidebar icons that show their setting

**Status: done, 2026-12-23.** All ten rows built. The table is `LIVE_ICONS`
(`ui/settings-schema.ts`), and the number is written as `--state`, not
`data-state`, so one CSS sum can turn or slide a part by it.

The icon at the start of a sidebar row shows what the row is set to: the Quality
gauge points left, up or right, and the Whimsy face grins at Softish and goes
square and flat at Harsh.

## Which rows

A row's icon reacts when it can draw the *result* of the setting. A tick box
already says on or off, so an icon that only repeats the tick stays as it is.

| row | states | how it changes |
| --- | --- | --- |
| Quality | Light, Balanced, Full | the needle swings: -58, 0, 58 degrees |
| Whimsy | Softish, Middle, Harsh | another face: `:D`, today's wink, a square `-_-` |
| Dark theme | off, on | sun, moon |
| Tilt cards | off, on | the card turns: 0, -12 degrees |
| Show axes | off, on | the centre's circle, then the axes through it |
| Show grid | dots, crosses | the marks the grid draws, which are crosses at Harsh |
| Spacing | 0 to 200 px | two cards slide apart with the slider |
| Snap to grid | off, on | the magnet gets pull lines |
| Show connections | off, on | two dots, then the line between them |
| Show paper | portrait, landscape | the sheet turns: 0, -90 degrees |

The first two were asked for. The other eight are a suggestion.

**Left alone:** the command rows (Save, New, Export), the folds, Palette (its row
already carries the palette's colours), Wallpaper graphics, Show readout, and the
pickers for colour vision and the mouse wheel, whose choices have no picture that
reads at 16px. The right-click menu shares `i-snap`, `i-grid` and `i-connect`
and keeps them still: its rows show a tick.

## How

**The state.** `ICONS` in `ui/settings-schema.ts` stays a table of names. A row
that reacts has a list of names there, one per state, or one name when the same
drawing moves. A second table beside it, `ICON_STATE`, gives the state as a
number:

```ts
'opt-whimsy': ['i-face-soft', 'i-wink', 'i-face-harsh'],   // ICONS
'opt-whimsy': () => board.settings.appearance.whimsy,      // ICON_STATE
```

The names stay whole quoted literals, because that is how `tests/icons.test.js`
finds them.

**The paint.** `paintControl()` in `ui/panel.ts` sets the `<use>`'s `href` and
writes the number to the svg as `data-state`. Two things to get right:

- It runs **before** the early returns. `paintControl()` leaves a slider alone
  while it has focus and never writes an `external` row, and Quality and Whimsy
  are one of each. Painted after those lines, both icons would stand still
  exactly while the slider is being dragged.
- No new events. Whimsy sends `settings` for each stop it passes
  (`previewWhimsy()`), and Quality calls `paintPanel()` (`ui/quality.ts`).

**The moving parts.** A stylesheet cannot reach inside a `<use>`, but it can move
the `<use>` element itself. So the gauge is two symbols, dial and needle, in one
svg, and `sidebar.css` turns the needle by `data-state`. Spacing is two cards the
same way. Tilt and Paper turn the whole svg, so `i-tilt` is redrawn upright. The
sprite has no other user of `i-tilt`.

**Motion.** The needle, the cards and the sheet move over `--dur-fast`, so the
whimsy level sets the pace and Quality's motion switch stops them. Faces and the
other swaps change at once. The first paint does not animate.

**New symbols:** `i-face-soft`, `i-face-harsh`, `i-sun`, `i-gauge-needle`,
`i-snap-on`, `i-grid-cross`, `i-axes-off`, `i-connect-off`, and one card for
Spacing. `i-gauge`, `i-tilt`, `i-axes` and `i-spacing` are redrawn.

## Drawings

On the sprite's 16 box, to its spec (stroke 1.5, round caps). `f` marks a shape
that is filled and has no stroke.

```svg
<!-- gauge: dial, needle (turned about 8 9) -->
<path d="M3.4 12.4a6 6 0 1 1 9.2 0"/>
<path d="M8 9V4.9"/>
<!-- face-soft -->
<circle cx="8" cy="8" r="6.2"/>
f <circle cx="5.7" cy="6" r=".95"/> <circle cx="10.3" cy="6" r=".95"/>
f <path d="M4.5 8.5h7a3.5 3.5 0 0 1-7 0z"/>
<!-- face-harsh: mitred corners, butt caps -->
<rect x="2" y="2" width="12" height="12"/>
<path d="M4.3 6.6h2.6M9.1 6.6h2.6M5.8 10.4h4.4"/>
<!-- sun -->
<circle cx="8" cy="8" r="2.7"/>
<path d="M8 1.6v1.3M8 13.1v1.3M1.6 8h1.3M13.1 8h1.3M3.5 3.5l.9.9M11.6 11.6l.9.9M3.5 12.5l.9-.9M11.6 4.4l.9-.9"/>
<!-- tilt, upright -->
<rect x="3.6" y="2.6" width="8.8" height="10.8" rx="1.2"/>
<path d="M3.6 10h8.8"/>
<!-- axes: off is the circle alone -->
<circle cx="8" cy="8" r="3.6"/>
<path d="M8 1.8v12.4M1.8 8h12.4"/>
<!-- grid-cross: nine at 3.2, 8 and 12.8, stroke 1, butt caps; one of them -->
<path d="M1.7 3.2h3M3.2 1.7v3"/>
<!-- spacing: each card slides 0 to 3.2 outward -->
<rect x="5" y="3.4" width="2.6" height="9.2" rx=".8"/>
<rect x="8.4" y="3.4" width="2.6" height="9.2" rx=".8"/>
<!-- snap-on -->
<path d="M3 4.6h3v5a2 2 0 0 0 4 0v-5h3v5a5 5 0 0 1-10 0z"/>
<path d="M3 7.4h3M10 7.4h3"/>
<path d="M4.5 1.2v1.2M8 1.2v2M11.5 1.2v1.2"/>
<!-- connect-off: i-connect without its line -->
<circle cx="3.6" cy="12.4" r="2.1"/> <circle cx="12.4" cy="3.6" r="2.1"/>
```

## Steps

1. The two tables, the paint and the symbols for Quality and Whimsy.
2. The other eight rows, on the same mechanism.
3. Checks. `tests/settings-panel.test.js`: every list in `ICONS` has a state
   that stays inside it. In Edge and Firefox: drag both sliders and watch the
   icon follow under the hand, undo a whimsy change, switch boards, and look at
   each state at 3x, in light and dark.

# How mbrd looks

The specification of the app's look as redesigned between 2026-12-23 and
2026-12-26: what the rules are, which token carries each, and what was turned
down on the way. How the look is applied, stored and derived is
[`architecture.md`](architecture.md), "Look"; which half of it belongs to which
layout is [`layout-settings.md`](layout-settings.md).

Numbers here are the ones in `web/assets/css/tokens.css` unless a file is named.
When the two disagree, the stylesheet is right.

**The look in a paragraph.** A new board is Middle whimsy, light, on the Dynamic
palette, which wears Neutral's greys until there are enough photos. Everything is
set in Geist but the sidebar's head, which is Vollkorn. Panels are white sheets
parted from the board by a hairline and a very light shadow. Shape comes from
fill and not from outline. What is on is black, what you press to do something is
blue, and the colour on screen belongs to the cards.

**What is not up for tidying.** The whimsy, the colour and every word in the
interface are the maintainer's choices. The redesign took out the parts that
could have come from anywhere (terracotta on cream, spaced italic capitals,
heavy soft shadows, boxes round every control) and left the personality.

---

## The three axes

| axis | values | where it lives |
| --- | --- | --- |
| Whimsy | Softish (0), Middle (1, the default), Harsh (2): `data-whimsy` | the board |
| Palette | Dynamic, Neutral, Papyrus, Absinthe, Tea rose, Orca: `data-palette` | the board |
| Theme | light (the default), dark: `data-scheme` | the board |

Any value of one works with any value of the others. A rule that needs all three
to be named is usually a missing token.

Quality (Light, Balanced, Full) is not a fourth one. It is per device and says
how much the device draws, never what the look is: see "Quality" below.

## The three levels of whimsy

| | Softish | Middle | Harsh |
| --- | --- | --- | --- |
| in a word | scrapbook | calm | Swiss print |
| face | Vollkorn throughout | Geist, with Vollkorn in the sidebar's head | Geist throughout |
| corner, `--radius` | 26px, small bars are pills | 13px | 0 |
| card shadow, `--item-shadow` | `0 2px 3px`, 16% | `0 2px 6px`, 20% | none |
| card edge, `--item-border` | 16% ink | 16% ink | full ink, `--rule-2` in the dark |
| panel edge, `--panel-edge` | 12% ink | 12% ink | `--rule-2`, which is ink |
| resting lean, `--tilt-max` | up to 3° | up to 1.5° | none, and snap comes on |
| hover | lifts 6px, grows 3% | lifts 3.6px, grows 1.8% | neither |
| picked up | rises 16px, leans 2° | only grows | nothing |
| overshoot, `--ease-back` | strong | slight | none: a snappy ease out, `--ease` |
| `--dur-fast` / `--dur-base` | 190 / 400ms | 130 / 240ms | 100 / 150ms |
| paper grain, `--grain` | 1.25 | 1 | 0 |
| colour blooms, `--wash` | 1.4 | 1 | 0 |
| grid | dots | dots | crosses |
| connection line | one curve | right angles, 16px corners | right angles on the grid |
| photograph | a print: mat, chin, caption | the picture | the picture, with an inset edge |
| fence | stitched cloth | a plain white sheet | a black line and a black name tag |
| wallpaper | on | off | off |

Wallpaper has a switch of its own per level, so the last row is only the default.

Circles that mean something (a swatch dot, the play buttons) stay round at
Harsh. The three names on the slider are specimens: "Softish" is the one italic
word the app prints in its own voice.

---

## Colour

### What each token is for

| token | job |
| --- | --- |
| `--paper`, `--paper-card` | the board; anything lying on it, panels included |
| `--paper-2`, `--paper-3` | a hovered control or a well; a pressed or chosen one |
| `--ink`, `--ink-2`, `--ink-3` | words; secondary words; icons at rest and faint print |
| `--accent` | the fill of the button that does the thing |
| `--accent-text`, `--accent-word` | the accent as a link, outline or focus ring; as small words |
| `--control` and its three | what is on: a tick, a slider's thumb |
| `--danger` | deleting, and only that and errors |
| `--note-1` to `--note-4` | the four note papers, mixed from the palette |
| `--web-line` | connection lines: one grey, in every palette and theme |

**The accent means "do it" and `--control` means "on".** It is never decoration,
so an icon at rest is grey. The two are the same colour in every palette but
Neutral.

### The palettes

| | light: paper, accent | dark: paper, accent |
| --- | --- | --- |
| Neutral | `#f7f7f7`, `#056dff` | `#171717`, `#056dff` |
| Papyrus | `#faf8f3`, `#b94900` | `#191817`, `#ff7023` |
| Absinthe | `#f8f9f4`, `#687b00` | `#141712`, `#98b300` |
| Tea rose | `#fdf7f6`, `#cd1f3f` | `#1e171a`, `#f83d57` |
| Orca | `#f4faf9`, `#008379` | `#0f1717`, `#00beb0` |

At Middle. Softish and Harsh each have their own version of every one.

- **Dynamic is the default**, and takes the board's colours from its pictures
  once there are three. Until then it wears Neutral, and says Dynamic while it
  does.
- **Neutral is grey everywhere, Softish included**: board, menus and cards. It
  splits the accent as Cloudflare does: what is on is black, white in the dark,
  and blue is only for main buttons, links and outlines. It has a yellow
  (`#edb500`) and a green (`#2c8c55`) of its own, and never an orange.
- **A palette with a colour themes everything at Softish**: board, menus, bars,
  cards and fences. At Middle the sheets are close to neutral and the colour is
  in the accent and the notes. At Harsh the accent is at its most vivid on a
  near-white sheet.
- **Papyrus is the bare `:root`**, which is why an empty `palette` in an older
  board still means Papyrus. It is not the default, and it was not edited to
  make Neutral.
- **A palette's chip is three shades of its own colour.** Neutral's are its greys
  and not its blue. Dynamic's is one chip with a "?" until it has found a colour.

Turned down for Neutral: its first rust orange, then black, yellow and magnolia
pink as the accent.

### The dark theme

A choice made on the board (Look, Dark theme), never taken from the system.

- **Charcoal with a hint of the palette**, clearly coloured at Softish, plain
  grey in Neutral. **Nothing is brown**: `darkSheet()` in `ui/pigments.ts` turns
  or drains the orange and yellow hues that would be.
- **Notes stay light paper with dark words**, a little dimmed. A dark yellow note
  is olive or brown however it is mixed.
- **Shadows are black.** Mixed from the light ink, they glowed.
- No colour blooms and no vignette. The grain stays, turned over.

**Force dark mode** (Settings, Debug) shows every board dark and changes none: it is
kept on the device, and exports and previews keep the board's own look. At AMOLED
the board, its fences and the interface are `#000`, told apart by a thin line, with
no grain. The cards look as they do in the ordinary dark.

### Contrast

A palette the app ships is to hold 7:1 for ink on paper and 4.5:1 for secondary
ink. One taken from pictures is repaired to the same, and `ui/pigments.ts` has
the floors. **A colour picked by hand is kept exactly**: only the words on it move.

---

## Type

**The app's serif is Vollkorn and its sans is Geist.** One face sets everything
at each level. The exception is the sidebar's head ("mbrd." and the three tab
names), which keeps the serif at Middle.

- **Upright everywhere.** Italics are left for what the user made italic, for the
  Softish label on the slider, and for documents whose own rules ask for it (a
  lyric in a screenplay, a theorem in LaTeX).
- **Weight 400 for titles**, with emphasis from an offset on
  `--display-weight` and never from a second face.
- **Interface sizes: 14, 13 and 12px** (`--t-body`, `--t-small`, `--t-tiny`), at
  all three levels. The board and documents keep their own.
- No letter-spaced capitals.
- **The Collage's letters are Fraunces**, on the board, the loading screen and
  the app icon. Lora sets its Cyrillic.
- Source Serif 4, Playfair, Fraunces, IBM Plex Sans, Unbounded and Overused
  Grotesk are choices in the font menus. Display and Body offer the same faces, sans in one column and serif in the other.
  Every bundled face covers Cyrillic itself or has one behind it that does.

---

## Shape, line and shadow

- **`--radius` is the only corner anybody sets.** `--leaf` (panels, and a control
  on its own), `--radius-sm` and `--radius-xs` are shares of it, so the slider
  moves them together. A menu's corner is its row's corner plus the gap between
  them, which keeps the two curves concentric.
- **A panel is parted from the board by `--panel-edge`**, and its shadow is so
  light that the line does the work. Bars take `--shadow-1`; panels, menus,
  dialogs and toasts take `--shadow-2`.
- **A card's shadow is one layer**, a step past the interface's. It was 22px at
  34% before the redesign, and looked wrong as soon as the panels' got smaller.
- **Behind a dialog: `--scrim` at 34%, no blur.**

---

## The interface: one row

The sidebar was drawn three times before the version that stayed. That one took
a part the app already had, the right-click menu's row, and used it for
everything. Every panel, menu and dialog is now made of the same parts, and they
sit in `sidebar.css`.

| part | rule |
| --- | --- |
| **row** | 30px high (44 under a finger): a grey 16px icon, the name, and at the far end a value, shortcut, tick or ›. No box. `--row-h`, `--row-r` |
| **hover, pressed, chosen** | `--paper-2`, `--paper-3`, `--paper-3`. Only the background changes: no accent on hover |
| **tick** | an 18px box at the end of the row, filled with `--control` |
| **switch** | one of several, as words side by side in equal parts, the chosen one filled |
| **slider** | the full width under its name, its value at the right. Pressing the name puts it back to its default (not Whimsy or Quality, which are places and not amounts) |
| **group** | a thin `--rule` line between groups. No headings |
| **title** | `.sheet-title`: up to 25px, upright. For the *app's* names only: a file's name is a row, at body size |
| **close** | `.sheet-close`: top right, 16px in a 28px box. A small question has none, since Cancel is the same press |
| **foot** | only where there is something to decide: two equal halves, Cancel in `--paper-2` and the action in `--accent`, or `--danger` where it deletes |
| **field** | a `--paper-2` fill and no outline; focus adds the accent line |

An outline is left only where there is nothing to fill: an empty tick box, a
swatch, the focus ring.

- **Anything with settings is a column of rows on the left and the thing it
  changes on the right** (Export as, Edit picture).
- **Export as grows**: a small box of three formats opens into the settings of
  one (`grow()`, `ui/export-options.ts`), on `--ease` as a fold does, with no
  overshoot. It had a spring of its own, and that was far too bouncy: nothing else
  here moves so. Flowers in the corners of a box never touch its buttons, moving
  or still.
- **Bars on the board** are the row lying down: no seams between buttons, a
  filled shape under the pointer, a thin line only between groups. An armed tool
  is `--paper-3`.
- **An icon shows what its row is set to** where it can: the Quality needle, the
  Whimsy face, the sun or moon, the magnet.
- **Album art stays** in the playlist, at its size. A trial shrank it away and it
  was put back.
- **Icons are 16px, stroke 1.5, round caps**, in one rule (`.ico`, `base.css`).

The three tabs read Board, Look and Settings (`system` in the code). Which row is
where is `ui/settings-schema.ts`, and is not repeated here.

**Idle.** After 15 seconds without a sign of life the controls on the glass fade.
Never while the sidebar is open.

**On a phone** the parts are the same at the touch size, and nothing moves. The
sidebar and the header panel, which fill an upright phone, are bigger still, the
size of the phone's own Settings: 54px rows, 17px names, 20px icons, in the menus
their rows open too (`mobile.css`).
**Held sideways**, every control keeps the corner it has upright, so the middle
and both sides are the board's. The foot has the toolbar itself, its tools by name
between undo and the right corner. The menu is one wide sheet in two columns, flush
with the top, foot and left, and the board behind it stays still
(`landscape.css`). Columns and rails down the two ends were built and turned
down.

---

## On the board

**Cards** are `--paper-card` with a hairline and one shadow. A rest at a slight
lean is a card pinned up by hand; Harsh, snapping and the Tilt cards switch all
stand every card straight.

**Notes** are paper in one of four colours mixed from the palette, with a tighter
corner than a card's. They stay light in the dark.

**Photographs at Softish are prints**: a mat round the picture, a deeper chin
under it, and the caption written on the chin. Cut-outs and videos are not.

**Folders and archives** are drawn as folders, in the accent, in grey in Neutral
and in the dark, with black lines at Harsh. As one shrinks, its name is the last thing to go and is never
cut in half.

**Fences** are one calm surface with the name written on it, and no shadow.

- White at Middle, with a faint hairline and a softer corner than a card's. A
  black line and a black name tag at Harsh. At Softish, cloth in the palette's
  own sheet, stitched round, a step off the board so that the cards on it stay
  the loudest thing there.
- A fence's own colour is the face *stained* with a note paper, never the note
  paper itself, or a note of that colour would vanish on it.
- With snapping on it is drawn 4px past its box, so that it all but touches the
  cards outside and never goes under them.
- A click picks one, and then a drag from anywhere on its open body moves it.
- Turned down: the cork board, a full-width white name bar, a dashed edge.

**Connection lines** are one grey at 1.4px whatever the zoom. They go round cards
and round fences, go into a fence that holds one of their ends, and show on top
of its face. Each meets the middle of a side. A pair that cannot be joined
without crossing a card is a straight red dashed line.

**Grid**: on, with the axes off and nothing else marking the middle of the board.

**Selection** is an outline 5px clear of the card, heavier at its corners, in
`--select`. It is drawn above every card and never in the card's own box.

**Hint cards** on an empty board are dashed at Middle and Harsh. At Softish they
are torn, ruled pages with a strip of tape, cream with blue lines in every
palette.

---

## The wallpaper

Cut-out photographs of flowers, leaves, feathers and stones that come in from the
window's left and right edges, over the paper and under the cards. The right side
is the left one mirrored. There are 78, and a board can have its own.

- **Each palette starts on its own**: Neutral a magnolia, Papyrus a pincushion
  protea, Absinthe a monstera, Tea rose an orchid, Orca cornflowers. Dynamic
  picks by the colour it found.
- **Things that touch in one photo stay one piece.** A piece is never cut
  through its flowers, and no new pictures are generated.
- **A piece moves as what it is**: a stem swings in, a stone settles, a feather
  or a loose leaf drifts.
- **It never disappears while the board is panned or zoomed.** The one way off
  screen is its own slide past the edge as the board is zoomed in.
- **A phone has it at Full only**, not at Balanced or Light.
- Drawn at 70%, leaning a little towards the palette's tones.

## The loading screen, the Collage and the icon

All of these are made of the wallpaper's cut-outs, most of them as letters.

- **Loading screen**: "mbrd" in Collage letters that change ten times a second,
  over "Plan it, see it. Sorted.", on the board's own paper. White scraps behind
  the pieces in the dark only. It fades out whole.
- **App icon**: a lowercase m in Collage letters on near-black (`#2b2624`), each
  piece with a white cut-out edge and no paper behind. Twelve others are in the
  Look tab, each a flower or an object over three cards; pressing the chosen one
  again goes back to the m. No shadows.
- **Collage letters** (`/collage`, and a pop-up that shares all of its code).
- **The link preview** (`og.jpg`, drawn by `tools/gen-og.mjs`): a bed of flowers
  from edge to edge, with "mbrd." in white Vollkorn over it. No board and no card.

`/patch` and `/privacy` wear the sidebar's parts: a panel at the left with the
title, and one flat sheet of text beside it.

## Quality

A level means the same thing on every device, the wallpaper on a phone aside. What each turns off is `PRESETS` in
`quality.ts`. What of it shows:

- **Full** is the look as described here.
- **Balanced** has no blurred backdrops, and its wallpaper fades in instead of
  moving in.
- **Light** also has no shadows, no grain and no animations. Card and panel edges
  get firmer to make up for the shadows.

What was decided on 2026-12-25 and is not all built yet is in
`research/quality-levels-and-phone-zoom-2026-12-25.md`.

---

## Adding to it

1. Use a part that is there. A panel that dresses itself is how the look came
   apart the last time.
2. Take a token and not a value. A literal colour is right in one palette, one
   level and one theme out of thirty-six.
3. Look at it at all three levels, light and dark, in Neutral and in one coloured
   palette, at 3x, in Firefox and in Edge.
4. No decorative gradients, coloured stripes on card edges, stacked shadows,
   browser-default controls, or pills where a circle or plain text fits.

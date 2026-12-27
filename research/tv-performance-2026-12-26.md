# The TV's cost, measured (2026-12-26)

What the TV card (`canvas/tv.ts`) and its box (`ui/tv-play.ts`) cost, what was changed, and what was
left alone. Measured in headless Edge on a desktop with an RTX 5070 Ti, a 175 Hz screen, and once more
with the graphics done in software to stand for a weak card. **Not measured: phones, Safari, the
Android app.**

## Changed

Milliseconds of work in each second, before and after.

| | main thread | graphics process |
| --- | --- | --- |
| A finger held on the glass | 134 → 15 | 347 → 73 |
| Tennis | 142 → 58 | 266 → 113 |
| Turning the dial | 226 → 168 | 318 → 244 |
| Only static | 44 → 24 | 68 → 57 |
| Opening the box, once | 20.5 → 9.1 ms | |
| The card on the board, software graphics, 100% | | 3619 → 2516 |
| The same at 300% | | 8048 → 3835 |

- **The card's shadow is a `box-shadow`, not `filter: drop-shadow()`.** The filter was worked out again
  for every frame of the clip. The blur is written doubled, since the filter draws it that wide, so the
  two look the same. On the RTX card the gain is too small to see.
- **Nothing is written twice.** Setting an SVG attribute or text to the value it has still redraws it.
- **The loop stops** once a held dent is still, and sleeps between two jumps of the static.
- **The static and the dent's map are drawn once** and kept, not at every opening.
- **The clips are a third smaller**: 1458 → 978 KB, SVT-AV1 at preset 0 and 4 more crf (`film.mjs`).
  Same VMAF (a score of how close a video looks to its source); frames compared by eye as well.
- **The clip holds still below `farZoom()`**, as GIFs do, on the channel's `.webp` (a browser copies only
  the first frame of an animated picture, not the one showing). The channel stays too. Added 2026-12-27.

## Fine as it was

A TV that is off, or out of the window, costs nothing. A clip on a still board is about 4% of one core.
Panning and zooming are no slower with a TV on the board. Nothing leaks over 20 openings. No TV file is
fetched without a TV.

## Not done, and why

- **A layer of its own for the picture** (`will-change: opacity` on the image): another 13% off in
  software at 100%, 34% at 300%. It turns one layer into about four, and layer memory is what made
  cards flicker on phones. Film 500% to 10% on a phone first.
- **Holding the board's clip while the box is open**: halves the drawing then, but the picture behind
  the box jumps to its still.
- **Smaller clips (480×360)**: about 80 MB less graphics memory for each clip (one takes about 180 MB,
  all five up to 357 MB), but softer in the box.
- No gain worth having: `<video>`, animated WebP, loading the box's code late, pausing while the board
  moves, scan lines made beforehand.

# One picture for a board that moves (2026-12-23)

`canvas/miniature.ts`. Measured on a Galaxy S22+ (120 Hz, Android 16, WebView
159) at Full, on a board of 161 cards of every type. The phone held its
processor to about 80% of full speed throughout, on 15% battery, so these are
the low end. Frames a second on the glass, middle of two runs, a real touch held.

| | cards | picture |
|---|---|---|
| pan at 14% | 113 | 120 |
| pan at 30% | 91 | 120 |
| pan at 50% | 100 | 111 |
| pan at 100% | 116 | 114 |
| zoom out, half a second | 56 | 86 |
| zoom out, a second | 65 | 112 |
| zoom in | 103 | 120 |

Pans at 50% and 100% are the cards either way; the difference there is noise.

## Why the cards were slow

A zoom out brings in some 120 cards. Each has to be built, laid out and put in a
layer of its own, and the new layers drawn before the view may move on. Smaller
build budgets, lower quality and keeping cards mounted gained nothing.

## What it took

Each of these was the difference between fast and no gain at all.

- **One layer.** A faint sheet behind all the cards; without it Chromium keeps
  148 layers. And CSS `zoom` for the small size: under a `scale` the cards do not
  join the sheet's layer.
- **Drawn before it is wanted.** Parked at opacity 0.001, whole, on screen and
  *over* the cards. Under them, or past an edge, the hidden parts are not drawn
  until the gesture.
- **Small photos.** A WebView has 194 MB for tiles here, and the picture takes
  58. When memory runs short its tiles go, and from the real photos each one
  drawn again cost 25 ms. From small ones it costs nothing to speak of.
- **The hidden cards left where they are.** Moved, they were drawn again at every
  doubling of the zoom, though nobody saw them.

## Traps

- **`setAttribute('style')` does nothing** in the built app, and says nothing: the
  CSP. Write through `.style`. `serve.py` sends no CSP, so it works there.
- **`requestIdleCallback` came once a second** in this WebView.
- **Measuring without a touch is wrong.** The GPU idles at 220 of 818 MHz and the
  panel at 24 Hz until a finger lands, which reads as 40-75 ms stalls at the start
  of every gesture.

## Tried and dropped

- The sheet in the real `#world`, and one for the shadows alone: slower.
- A picture of four screens rather than six: no memory warnings, but it takes over
  later, and zooming out was slower for it.

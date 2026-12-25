# Quality levels, and a phone zoom that does not flicker

**Status: open.** Step 1, the baseline, is done, and so are the questions. Step 2, the flicker,
is written and filmed, and waits for the maintainer to try it. The work is on the branch `quality-levels`, which starts from `text-zoom` (v0.921) with
`look-experiment` merged in, not from `look-experiment` as "Finishing" says.

You are taking over from a session that worked on phone speed for two days. The
maintainer's verdict: it feels no faster than the older app, and the flickering is
"ATROCIOUS" and "not acceptable for release". Start with fresh eyes. Read this whole
file, then `CLAUDE.md`, then the header of every file before you change it.

`research/card-pictures-2026-12-25.md` is done: text files keep their own look zoomed out,
every other card keeps its label.

## The goal

1. **No flicker, on any level, on any device.** This comes before frame rate.
2. **The quality slider means something**, and means the same thing on every device.
3. **A zoom and pan that feel clearly smoother** than the public v0.799, side by side
   on the same phone and board, in the maintainer's own hands.

## What the maintainer decided

Settled. Do not ask again, and do not reinterpret.

**The levels are global.** A level looks and behaves the same on a PC and on a phone.
Only the starting level differs by device. This is about how the board is drawn: touch
targets, menus and phone layouts stay as they are.

| | Full | Medium (`balanced`) | Low (`light`) |
|---|---|---|---|
| In short | How it looks on a PC now. Uncompromised good looks | Made with phones in mind | For the weakest devices, still undeniably mbrd |
| Animation | All | **As much as Full, same general feel** | Short useful ones: menus opening, cards moving into place. The wallpaper stands still |
| Shadows, still | Always, at every zoom | Always, at every zoom | None, as now |
| Shadows, moving | As on a PC now | Stay when zoomed in; go past a certain zoom-out, back when it stops | None, as now |
| Photos zoomed in | The original | The original | The original, once the board stops. Today never |
| Work per frame | Whatever it takes, without flicker | Lighter: take out what you find necessary | As little as possible |

- "Shadows, still: always" is a change to Full too. Today both levels drop them when
  the board rests below about 40% (55% on a phone).
- For Medium the maintainer named shadows and left the rest to you ("whatever you deem
  necessary also"). Anything else that visibly changes needs a side-by-side picture
  and a yes.
- Medium keeping the animations means the wallpaper's slide and pull belong on Medium
  too. Today they are Full only, and `CLAUDE.md` says so. Update that line with the code.

**Starting level**, for someone who has never touched the slider:

- PC with more than 8 GB of memory: Full. A browser that cannot say (Firefox, Safari, Chromium
  old enough to stop at 8): Full too.
- Phone with a Snapdragon 8 series chip: Full.
- Everything else: Medium.
- A level somebody has chosen always wins. Never move it for them.

**Drawing pictures of the cards on the graphics chip while the board moves** is allowed,
but **only as a last step**: first no flicker and a lighter Medium. If that is not smooth
enough, build it behind a hidden switch for the maintainer to judge.

**Older rules that still hold**

- The wallpaper never disappears while the board moves. See `CLAUDE.md` for its one way
  off screen.
- The grid dots do not hide while the board moves.
- One test app on the phone, "mbrd TEST" (`com.valjdakosta.mbrd.bench`).
- Look, whimsy and copy are the maintainer's. Do not simplify them away for speed.

**Cards still to come during a pinch out** (they are not built until it pauses, `text-zoom`):
a tiny blurred copy of the card is fine and does not count as flicker. A grey rectangle is not
fine: text, sound, 3D and other cards need a blurred copy of themselves too. Measure what
making one costs first, and show it.

**The slider keeps its names**, Light / Balanced / Full.

## Asked and answered

On 2026-12-25, with pictures from the phone. The answers are in the section above; what was
known when asking stays here.

1. **What Low may give up.** It gets back the useful animations and the sharp photos, and
   nothing else. Until then it does this:
   - no card shadows at all, still or moving
   - no paper texture over the window, no blurred panel backdrops
   - no animations or transitions anywhere, and the wallpaper stands still
   - GIFs frozen
   - photos at 1024 px, never swapped for the original when zoomed in
   - 4 cards built per frame, against 12 at Full

2. **PCs that do not say how much memory they have.** On one PC with 32 GB, Chromium 149
   says 32, Edge 145 says 8 and Firefox 155 says nothing. So 8 from an old Chromium means "8 or
   more". The desktop app can read the real number (`os.totalmem()`).
3. **The names.** Kept.

For the chip: the Android app can read `Build.SOC_MODEL` (Android 12 and later), and older
phones need a fallback. On the web, the WebGL renderer name gives the Adreno model. Read on the
S22+: `ro.soc.model` is `SM8450`, and WebGL's `UNMASKED_RENDERER_WEBGL` is "Adreno (TM) 730".

## The baseline, 2026-12-25

S22+, both builds in the same shell and at Full, the 161-card board, three films each of 800 and
450 ms pinches from 500% to 10% and back, and of pans at 500%, 100%, 30% and 10%.

| | v0.799 | v0.921 |
|---|---|---|
| Memory warnings, 800 ms pinches | 67, 26, 48 | 27, 9, 20 |
| Memory warnings, 450 ms pinches | 7, 20, 60 | 53, 34, 44 |
| Memory warnings, pans | 0, 0, 0 | 0, 0, 0 |

- **v0.799 is no better a base.** Photos go white around 100%, and at 21% nearly the whole board
  is gone for a frame.
- **v0.921** loses parts of cards at 590%, the whole board at 418% and again at 66%, and shows half
  cards for several frames around 84%, all on the way out from a zoom-in.
- `look.py` flags fast pans that are fine, so its count alone means nothing. Look at the frames.
- The films and scripts are in `research/phone-harness/` in the main checkout, which git ignores.
  `base.ps1 <build> <label>` takes the whole set, `tree.ps1` builds any worktree into mbrd TEST.

## Step 2, the flicker, 2026-12-25

Films on the S22+, same board. **Not fixed until the maintainer has tried it on the phone.**

| | v0.921 | after |
|---|---|---|
| Full, memory warnings per film | 9 to 53 | 0 in all nine, and 0 with 60 connection lines |
| Medium, memory warnings | not filmed | 0 in five of eight, 1 to 2 in the rest, no holes seen in the frames |
| Low, memory warnings | not filmed | 0, 0 |
| White flashes at rest, six films (`flash.py`) | 53, before the last three causes | 2 on Full, 1 on Medium, each a speck |

The causes, each found before it was changed:

- **Past 100% nothing held the drawing**, so the whole board was drawn again at every frame.
  An animation that moves nothing now holds it for the length of the gesture (`_hold()`,
  `canvas/viewport.ts`), from just under 100%, where Chromium's rounding stored it at 4x.
- **The paper texture took 35 MB** of the memory the cards need, because of `createPattern()`
  (`canvas/grain.ts`). It is stamped now, at most 4 of 255 steps apart on the PC.
- **A card built after a pinch covered its blurred copy before its photo was ready**, white for
  up to 0.4 s (`arrive()`, `canvas/items.ts`).
- **A photo went white for 25 ms** when its original was swapped back for the copy
  (`swap()`, `canvas/hires.ts`).

Left as it was, for the maintainer to judge: zooming in again without a pause, cards stay soft
with a thick grey edge until the fingers stop. v0.921 did the same; v0.799 sharpened on the way.
Swapping mid-gesture was a measured hitch (`canvas/stills.ts`).

Films made while the PC was busy have strokes of up to 5 s. Check the stroke times in the
`.json` before trusting a film, and film with nothing else running.

## What is known

### The flicker, filmed on 2026-12-25

S22+, mbrd TEST at look-experiment's phone code (v0.898 and later), Full, 161 cards,
pinching from the middle of the board through the whole range, 500% to 10% and back.

| Film | Frames with cards missing (`look.py`) | "tile memory limits exceeded" in the log | Pauses over 25 ms |
|---|---|---|---|
| 0.8 s pinches | 7 | 22 | 116 |
| 0.45 s pinches | 20 | 41 | 87 |

- **Rectangular regions of a card vanish for a frame**, showing the board behind. That is
  the shape of the browser's tiles: the squares it draws a layer in.
- **Whole cards and the whole board vanish too.** At about 70%, two frames in a row had
  no card on them at all, only the grid.
- **Most of it is zoomed in**, between about 190% and 650% (a pinch overshoots 500%), and
  on the way out from there. The last session's film went no higher than 180%, which is
  how it could report the flicker as fixed.
- The program counts too few: it cannot see cards that arrive late at an edge.

Films and sheets: `research\phone-harness\full\` (`look-d1.png`, `look-d2.png`, `look-c2.png`,
`d1.mp4`, `d2.mp4`). Look at those three pictures first. Do not commit them: this repository
is public and the board holds a photo.

### Why the slider does nothing for speed

- Every phone starts at Full, and Medium and Low were never measured on the S10.
- On the S22+ the last session noted that changing the level made no difference to zoom
  speed. The cost is the browser drawing every card again as the zoom changes, and no
  level reduces that.
- Medium today is nearly Full: 1152 px photos, no backdrop blur, 8 cards per frame, no
  wallpaper movement.

### Rules that depend on the device, not the level

These are what "global" has to deal with. Start from `onTouch()` and `onSmallScreen()`.

- `canvas/viewport.ts`: `LAID_OUT` (the board laid out 4x and shown 4x smaller),
  `_hint()`, `_unpin()`, `sharpensMidGesture()`, `_shadowsOut()`, `LOD_ZOOM_SMALL`
- `canvas/grid.ts`: `gridStep()` and `tierFade()` take a touch flag
- `css/canvas.css`: `#item-shadows` under `pointer: coarse`, and Balanced's own rule under
  `pointer: fine`
- `css/wallpaper.css`: the `pointer: coarse` block
- `ui/wallpaper.ts`: `glides()` and `still()`

A browser-engine workaround may still ask what engine it is on. A choice about looks may not.

### What was tried

- **One ready-drawn picture of the whole board while zooming** (`canvas/miniature.ts`,
  v0.845 to v0.846). Caused the worst flicker, reverted. Do not bring it back.
- **Laying the board out 4x** (`LAID_OUT`, v0.892 to v0.898). Cut memory from about 175 to
  30-38 MB when zoomed out. Past 100% it switches to another hint, and that is the range
  that flickers now. That link is a suspicion, not proven.
- **Drawing the board again every 1.5x of zoom** (`PIN_OUT`). 1.25 and 1.8 were both worse.
- **Keeping every card mounted, small pictures while zooming out, smaller build batches**:
  no gain.
- **Graphics-chip prototype** (`research\phone-harness\proto`, scratch): fast zoom out went from 27
  to 84 fps on the S22+ and 44 to 60 on the S10. It has no lines, grid, shadows or 3D models,
  drew photos as flat colour, and took about 50 seconds to prepare.
- **Worth keeping, probably:** `carried()`, which stops the browser sorting every card on
  every frame, and the faster opening of big boards.

More in `research/phone-zoom-2026-09-20.md` and `research/performance-2026-12-23.md`. One line
from the first: "The board has to be cheaper throughout, not cheaper in bursts."

## How to work

**1. Get a baseline.** Film the public v0.799 (commit `972d673a`) and today's
`look-experiment` with the same script, board and phone. Install v0.799 as mbrd TEST for
this, one build at a time. The maintainer said an older build, v0.550, flickered "very
little", so find out which change made it worse. Show both films before you build anything.

**2. Remove the flicker.** Find the cause before the fix. Taking workarounds out is as good
as adding one, and if v0.799's zoom code is the better base, say so and go back to it. Keep
what came later for other reasons.

**3. Make the levels real and global.** Then the starting level.

**4. Make Medium light**, measuring each thing you take out. Keep only what pays.

**5. Only then, if it is still not smooth, the graphics chip.** Ask before starting.

Hand the maintainer the phone after steps 2, 3 and 4 and wait for a verdict. If two
different fixes for the same problem fail, stop and explain instead of stacking a third.

## How to know it is fixed

Being smooth on average is not the test. A frame with something missing is.

- **Film it**: `node fullzoom.mjs <name> 448x976 <pinch ms>` in `research\phone-harness`. It covers
  500% to 10% and back from the middle of the board, with and without rests. Run 800 and
  450 ms, three films each, plus pans at 500%, 100%, 30% and 10%, which it does not do yet.
- **Look at every frame yourself**, as contact sheets. `look.py` only helps to find the worst.
- **Pass:** no frame in any film with a card or part of a card missing, no card changing
  its look in the middle of a gesture, and no `tile memory limits exceeded` in `adb logcat`.
- **Every level**, Full included, and a board with about 60 connection lines.
- **Small films do not make the app draw less**: `--size` shrinks only the recording. Do not
  change the phone's own resolution to test.
- **Then the maintainer tries it.** Never write "fixed" before that. Say what you filmed and
  what you saw.

On a PC, prove Full has not changed: the same screenshots before and after, in Edge and
Firefox, apart from the shadows that now stay when zoomed far out.

## Phones and safety

- **S22+**: Snapdragon 8 Gen 1, 120 Hz. Has the public v0.799 and mbrd TEST. Power saving
  caps it at 60 Hz: check `settings get global low_power`.
- **Galaxy S10**: 60 Hz only, slower. By the rules above it starts at Medium. It still has an
  old test copy (`.perf`) that can reach real boards. Never open that one.
- **Never drive the real mbrd app with a script.** Its boards are the maintainer's. The last
  session wrote 160 test files into one.
- mbrd TEST must have no storage access. `cdp.mjs` checks and stops if it has. Keep that check.
- The harness is in a temp folder. `cdp.mjs`, `up.mjs`, `restart.ps1`, `put.ps1`, `apk.ps1` and
  `seed.sh` are what you need. `apk.ps1` copies assets only: run `npm --prefix mobile run stage`
  when a file is added.
- Launch with `am start`, never `adb monkey`.
- Tell the maintainer before you use the phone, and when you are done with it.

## Finishing

- Work on a branch of its own, in a worktree, from `look-experiment`. Other sessions share
  this repository. Commit with `save.bat quick-commit`. Never push.
- Run `npm test`, lint, typecheck, build and `node tools/smoke.mjs`.
- Update the notes in `quality.ts` and `CLAUDE.md` that this makes untrue: `quality.ts` calls
  the levels "per-device".
- Replies in short, plain English, the result first, and what you did not check.

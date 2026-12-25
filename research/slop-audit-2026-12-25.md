# Slop, tests and waiting time, 25 December 2026

**Status: carried out, 2026-12-25: the bugs, then the clean-up.** About 30,000 lines
net are gone. Left out, because a second look said the code earns its place or the
change would alter behaviour: A26, A27, A60, A62, A81, A82, A116, A127, A130, B55,
B66, B77, B98, B111, B144, B158, B171, B172, B176, B184, B187, B196, B201, B204, D11,
D14, D15, D29, D33, D44, D45, D55, D59, D64, D71, D76 to D80 and D84, with parts of
A95 to A97, B22, B23, B51, B53, B60 and D39 to D42. B20, B160 and C14 stay by the
maintainer's choice. Every interface sound went too, except the cleaning game's.

About the bugs: "Delete the
earlier versions" in the inventory had B179's hole as well and is fixed with it. D60
is built, which also ends D54 and A124. Three things differ from the findings below:

- C25 no longer happens. Its test, which was marked as expected to fail, passes in
  Edge and Firefox and is an ordinary test now.
- A40 is fixed for drawings only. An archive or a folder is drawn as a plain card in
  an exported picture, so its shadow there is right.
- One more bug was found on the way and fixed: on the phone, allowing storage access
  later moved the boards to Documents and left their earlier versions behind.

Four agents read every hand-written source and test file in full, about 215,000
lines, at commit `66c40232`. Then each one tried to prove another's findings
wrong. Of about 440 code and test findings, 10 were wrong and are not counted
below. Every finding with its verdict is in the appendix. Vendored and generated
files were left out.

The line numbers are from the working tree of that night, while another session
was changing the wallpaper and the collage. Check them again before cutting.

## The short version

| | lines that can go | how sure |
| --- | --- | --- |
| code, CSS, shells, tools and tests | about 5,900 | checked twice, by reading and searching |
| comments (history, tuning diaries, the code said again) | about 15,000 | an estimate from reading, give or take 20% |

- About 1,200 of the 5,900 need a decision from you first (see "Your call").
- 40 bugs, none refuted, and one swallowed error (D20). 17 were reproduced by running code. The rest come from
  reading only. Two matter most: one destroys a font or wallpaper, one sends
  history the person thinks is left out.
- The tests are good: no flaky failure in 10 full runs, about 16 s a run. One
  file can go, 56 can be trimmed, 168 stay.
- Past sessions lost time to long commands run in the foreground, not to a slow
  test suite or a slow build.

## Bugs

"Ran" means reproduced in Node. "Read" means found and confirmed by reading.

### Fix first

| ID | what goes wrong | where | seen |
| --- | --- | --- | --- |
| B179 | **Data loss.** Add a font or a wallpaper picture, delete its card, empty the drawer: the file is destroyed. The next save has no font or wallpaper. `emptyTrash()` keeps what cards use and forgets `settings.fonts` and `wallpaper`. | `trash.ts:436-457` | ran, twice |
| B147 | **Privacy.** "Send the viewing copy" of a board with a board inside still sends the inner board's history, deleted cards and full-size photos. | `storage/viewing-copy.ts:27-31`, `storage/storage.ts:423,470,496` | ran |
| B148 | A board card pasted into another board loses its inner board's font and wallpaper. | `board-tree.ts:154-166` | ran |
| D18 | Renaming a board empties its "Earlier versions" on desktop and phone. The old copies stay on disk under the old name. | `desktop/backups.mts:20-24`, `MbrdBackups.java:60-65` | read |
| B139 | A moving PNG becomes a still picture after Optimize. | `optimize/picture.ts:29,352-368` | ran |
| B1, B2 | A long pen stroke lags while it is drawn, freezes on lift, and can end as 2 points: 24,000 points took 3.6 to 7 s and became a straight line. The pen is still behind the Debug switch. | `canvas/strokes.ts:138-166`, `canvas/input.ts:1906-1912` | ran, by three agents |
| D20 | On the desktop, a delete the system refuses is reported as done, and the value is back at the next start. | `desktop/store.ts:93-96` | read |

The slowest test in the suite covers B2 and hides it: it accepts any answer from
2 to 2,000 points.

### Seen by users, smaller

| ID | what goes wrong | where | seen |
| --- | --- | --- | --- |
| A41 | The phone Feed keeps the old picture or name after an edit. | `ui/feed.ts:456-471` | read |
| A115 | Turning the wheel over Find's results closes Find. | `ui/search.ts:170` | read |
| A67 | Cropping a card with the grid off moves it. | `ui/darkroom.ts:743-767` | worked out |
| A69 | A stopped cut-out leaves the picture pulsing. | `ui/darkroom.ts:476-538` | read |
| A40 | Saved pictures of a board get a card shadow behind drawings, zips and folders. | `ui/snapshot.ts:486` | read |
| A70 | Word's underline "none" and bold "false" show as underlined and bold. | `ui/documents.ts:293-296` | read |
| A71 | A CSV field such as `5" pipe` joins two rows into one. | `ui/documents.ts:733` | ran |
| D85 | With "more contrast" in the dark, the board behind a dialog goes white. Two dialogs are left out. | `quality.css:393-405` | read |
| D86 | Disabled buttons look live in the tour bar and the Playlist window. | `chrome.css:1058`, `mobile.css:1267` | read |
| B104 | One failed download of the PDF reader makes every PDF a grey card until a reload. `import/archive.ts:281` has the same fault, and Edge keeps failing on the same address, so the retry needs a changed one. | `import/pdf.ts:67-76` | read |
| B3 | The same for background removal: one failure, then never again in that session. | `canvas/matte-worker.js:53-81` | ran |
| B85 | A mixed drop of more than 500 files asks the same question two or three times. | `import/drop.ts:624-664` | read |
| B37 | One clip of a single flat colour sends every later clip the slow way. | `canvas/poster.ts:140-147` | read |
| A73 | Deleting boards from two places gives the wrong message (desktop). | `ui/library.ts:770-789` | read |
| D17 | Several boards opened at once: if one is unreadable, none opens (desktop). | `desktop/main.ts:1013-1022` | read |
| C25 | Known: a middle press during a left drag drops the move with no undo step. | `canvas/input.ts:1077` | read |

### Odd files and corners

- 3D files: B116, B117 and B119 (missing curves, colours and polygons), B118
  (1.2 MB of broken STL hangs the tab for half a minute or more), B120 (wrong number in
  the question), B121 (a STEP shell of 150,000 faces fails to open), B122 (a
  broken FBX asks "too big?" instead of failing).
- App packages and books: B102 (no icon for a big `.xapk`), B103 (no cover when
  the name holds a bare `%`).
- Desktop and phone housekeeping: D19 and D37 (a killed app leaves temp files for
  good), D21 (wrong update message on Linux), D38 (two presses on Update show a
  false error).
- Tools and debug: D54 (a palette tool prints NaN for three palettes), B68, B82.
- A18 is wrong in the code and shows nothing today.

## What can go

Lines after the second check:

| | app `ui/` | app core | CSS, shells, tools | tests | all |
| --- | --- | --- | --- | --- | --- |
| the same thing written twice | 387 | 845 | 396 | 343 | 1,971 |
| dead | 101 | 109 | 536 | 35 | 781 |
| old support | 34 | 10 | 1,009 | 30 | 1,083 |
| tests with no value | | | 36 | 1,130 | 1,166 |
| built for more than one use, used once | 154 | 148 | 200 | | 502 |
| wrappers, impossible checks, repeated types | 128 | 251 | 18 | | 397 |
| **code** | **804** | **1,363** | **2,195** | **1,538** | **5,900** |
| comments (estimate) | 3,400 | 6,800 | 3,210 | 1,750 | 15,160 |

### Low risk, do these in any order

1. **Leftovers in the shells, 327 lines.** `desktop/batch-probe.mjs`,
   `favicon-cors.mjs` and `brands.txt` (D1, D2), and Android Studio's template
   icon (D24). Nothing calls or names them.
2. **The unused "taut" line shape** in `web-route.ts`, 48 lines (B180). It never
   ran in 60,000 random boards.
3. **Styles for things that no longer exist, about 80 lines.** The native select
   (D61), the colour question (D62), the Timeline's half of the foot bars (D67).
4. **Dead Feed fields and settings options, 60 lines** (A42, A75).
5. **`state.ts`'s double import and export lists, 55 lines** (B195).
6. **Decoder workers written out several times, 40 lines** (B105).
7. **Tests:** delete `storage-clear`; trim `clean` (180 lines of tests for the
   hidden game); share the mesh builders and the fake desktop shell (C8, C1).

### Needs care

- The mesh readers' shared parts (B124, B125, 85 lines). They read files the app
  did not write.
- The CSS duplicates (D68 to D79). They need a look on screen at every quality
  level.

### Comments

This is by far the largest pile and the lowest risk, but it is also the one that
depends most on taste. The worst files are `ui/settings-schema.ts`, `clean.ts`,
`storage/storage.ts`, `canvas/items.ts`, `canvas/viewport.ts`, `tokens.css` and
`import/drop.ts`. Start with the comments that are **wrong or sit over the wrong
code**, because they mislead a reader today: B26, B52, B170, B177, B194, B202.

### Findings that were wrong, do not do them

- A4 and A6 would make an import loop. A68 would stop cropped cards from fitting
  the grid. D83 still reaches small phones held sideways.
- Keep these tests: `close-plate`, `embed` (it alone checks that nothing contacts
  YouTube or Spotify before a press), `state-board`, `bench`, `inventory`,
  `layout-settings`.
- D51, D63 and D65 are partly right. Followed as first written, each breaks
  something. The appendix has the corrected version.

## Your call

About 1,200 of the lines above depend on the first four answers. The last two come on top:

1. **D60, 960 lines:** the second colour palette for Safari before 16.2. Yes on
   25 December, and removed.
2. **A32 and A33, 142 lines:** the rejected looks in the grime bench.
3. **B20 and B160, 90 lines:** a profiler switch and the full storage count in
   the Debug fold.
4. **D46, 29 lines:** copying every release to the old `mbrd-release` repository.
5. **A3, 62 lines:** seven sounds nothing plays. They are a vendored set.
6. **C14, 42 lines:** can a board file from v0.197 still exist?

## Slow tools and compute

From the logs of 20 to 25 December, the days that record true start times: 21.2
hours of waiting on tools. Overlaps inside one chat are counted once.

| where the time went | hours | calls |
| --- | --- | --- |
| phone tests, with the build before them | 8.4 | 624 |
| wallpaper picture generation (GPU) | 4.1 | 288 |
| other shell commands | 3.4 | 1,280 |
| desktop speed comparisons | 2.2 | 127 |
| the full test suite | 1.0 | 125 |
| browser scripts | 0.7 | 98 |
| typecheck, web build, single tests, `save.bat`, waiting loops | 1.4 | 276 |

**14.8 of the 21.2 hours are 342 commands that ran for more than a minute. None
of them ran in the background, and 312 chained three or more steps.** So the chat
stood still, and one failed step near the end cost the whole chain. Nine hit the
10-minute limit and were cut off.

The phone build is not the problem. Repeated in a copy, it takes 2 to 3.5 s when
warm. The minutes are the filming and measuring on the phone after it.

Memory ran out twice in the largest logs: the graphics card on 21 December
(picture generation), and one Node screenshot script on 24 December.

| | fix | win | risk |
| --- | --- | --- | --- |
| 1 | Run anything over a minute in the background, one step per command, and work on something else meanwhile. A line in CLAUDE.md. Speed comparisons still need the PC to themselves. | high: up to 14.8 h in five days was blocked this way; how much comes back depends on having other work | low |
| 2 | While editing, run only the test files the change touches, and the full suite once before a commit. 55 of 153 full runs came within 3 minutes of the last one. | about 20 min in five days | low |
| 3 | Let the typecheck keep a cache file: 5.8 s becomes 1.4 s (measured twice on a quiet PC). Two settings in `tsconfig.json`. | about 4 min in five days | low |
| 4 | CI: keep the downloaded browser between runs. That step is 22 s of an 84 s run. | about 15 s a run (estimate) | low |
| 5 | CI: run the tests beside the other checks. | about 30 s a run (estimate) | low |

4 and 5 are hardly worth it: CI runs only on a push to main, and the deploy does
not wait for it. Fixing the slow pen test (B2) saves 4 s of processor time, but the
suite did not get measurably faster without it.

**Disk space:** J: is 98% full (25 GB free). The `mbrd-*` folders in the temp
folder on C: hold about 13 GB. `mbrd-phone` alone has 80 old phone builds (2.9 GB)
and recorded films (3.8 GB). It also holds the phone test scripts and a folder
called `user-board-backup`, so do not delete it whole.

## Not checked

- No page, phone or desktop app was opened. The bugs marked "read" need one look
  before a fix is called done.
- Nothing was deleted and tested. "Covered by another test" is from reading.
- CI runs from August no longer say which step failed, and four lookups did not
  answer. The two failures that do are lint errors in September.
- 58 of the 70 comment findings had no second check.

## Appendix: every finding

One line per finding: ID, type, place, lines, risk, what it is. Under it, the
second check: verdict, corrected lines, reason. A is `ui/` and its neighbours, B
the app core, C the tests, D the CSS, shells and tools. Paths in A and B start at
`web/assets/js/`.

### A: ui/, arrange/, cuelume/, stickers/, media/, platform/

- **A1** LEGACY, `cuelume/engine.ts:316-329`, 13 lines, low. One-time "put everybody back to Off" reset (`mbrd.soundReset`) from when the default was Medium, until v0.317; the app is past v0.90. Only `initCuelume(stored = readPref(PREF))` is needed
  - *HOLDS, 13 lines.* Only engine.ts reads the key. Cost as A says: a device not opened since v0.317 gets its old level back.
- **A2** DEAD, `cuelume/recipes.ts:293-300`, 8 lines, low. `IDLE_SOUNDS`, a list of recipes nothing uses, exported for tests/cuelume.test.js only (its assertions go too)
  - *HOLDS, 8 lines.* Tests only, and the test that reads it (cuelume.test.js:51-58) is there to make people justify spare recipes, so it goes with A3 or not at all.
- **A3** OVERBUILT, `cuelume/recipes.ts:79-114,130-137,174-182,201-210`, 62 lines, medium. Seven recipes no cue names (sparkle, droplet, bloom, whisper, release, loading, scan). Only the sound bench page can play them. The owner's call: they are a vendored palette
  - *PARTLY, 0 lines.* Nothing plays them, true, but CLAUDE.md says the recipes are vendored from Cuelume number for number, and vendored code was out of scope. 62 lines only if the owner drops that rule.
- **A4** DUP, `cuelume/recipes.ts:6-19`, 12 lines, low. `own()` is `hasOwn()` of util.ts written again, with 12 lines saying why. engine.ts next to it already imports prefs.ts, so the "no imports" purity buys nothing at runtime
  - *WRONG, 0 lines.* Importing util.ts here makes a loop: util > errors > notify > cuelume/engine > recipes. tests/layers.test.js fails on any import cycle.
- **A5** WRAP, `cuelume/recipes.ts:302-306`, 4 lines, low. `voiceFor(cue)` is `CUES[cue]`, kept "for a future dimension" (old: engine.ts re-exports it too, line 1017, and nobody imports it, CUE_NAMES or RECIPES from there)
  - *HOLDS, 4 lines.* One-line function; the engine re-exports have no reader. cuelume.test.js:47 checks voiceFor.length and changes with it.
- **A6** DUP, `cuelume/engine.ts:373-378`, 5 lines, low. The reduced-motion query again; util.ts has `reducedMotion()` (old: 2026-10-15 audit). util.ts is base layer, so allowed
  - *WRONG, 0 lines.* Same loop as A4: util > errors > notify > cuelume/engine. The copy is forced by the layering, not an oversight.
- **A7** IMPOSSIBLE, `cuelume/engine.ts:96-99, 719-720`, 5 lines, low. `source.stop()` right after `start(…, duration)` with a comment calling itself redundant; and a fallback for a browser with no `console.table`
  - *HOLDS, 5 lines.* start() already carries the duration; console.table exists everywhere this runs.
- **A8** DEAD, `cuelume/engine.ts:989-1014`, 26 lines, low. `stopCuelume()` has no caller in the app, only tests/cuelume.test.js. A test seam, so it can also stay
  - *PARTLY, 0 lines.* No app caller, true, but every cuelume test resets the module through it (cuelume.test.js:212). It is a test seam, not dead code.
- **A9** COMMENT, `cuelume/engine.ts`, 270 lines, low. 449 of 1,019 lines are comments, many telling old versions: 389-395 ("The whimsy tier was read here … It does not any more"), 911-926 (a guard that "is gone", 16 lines), 443-471 ("The bug this is the whole of"), 562-589, 615-634, 161-182. A line or two each keeps the reason
- **A10** COMMENT, `cuelume/recipes.ts`, 150 lines, low. 353-417 is a 65-line essay for one number per recipe; 519-552 repeats measured dB for a table; 308-326; 569-583
- **A11** DUP, `arrange/arrangements.ts:724-732`, 8 lines, low. (old) `mulberry32` is still written three times: here, canvas/strokes.ts:553, perf/frames.ts:173. Move one to util.ts
  - *HOLDS, 8 lines.* Repeats B12 (strokes.ts copy) and B79 (frames.ts and this one). Count it once.
- **A12** IMPOSSIBLE, `arrange/arrangements.ts:174-175, 481, 576`, 3 lines, low. `SCATTER_FILL = 1` multiplies by one; `?? laid.placed` after an index always inside 0..127; `|| ORDERS[MOBILE_DEFAULT]` after `mobileArrangement()`, which only answers ids in ORDERS
  - *HOLDS, 3 lines.* ORDERS and MOBILE_ARRANGEMENTS carry the same ids, the index is held to the sector count.
- **A13** WRAP, `platform/platform.ts:297-300`, 4 lines, low. `refForHandle()` only calls the private `refFor()`; export that one
  - *HOLDS, 4 lines.* One caller plus platform.test.js, which uses the exported name.
- **A14** DUP, `platform/electron.ts:125-130`, 6 lines, low. `abort()` written again from platform.ts:278-283, which this file already imports from
  - *HOLDS, 5 lines.* electron.ts already imports a value from platform.ts, so no new edge.
- **A15** OVERBUILT, `platform/platform.ts:387-394`, 2 lines, low. `viaInput(spec, multiple)`: the one caller always passes false
  - *HOLDS, 2 lines.* One caller, always false. `input.multiple = false` must stay.
- **A16** COMMENT, `platform/platform.ts, platform/electron.ts`, 45 lines, low. 302-311, 344-354, 437-454 tell a story where two lines would do; "Plan §4 *files*" (50, 100, 137) point at a plan that is gone
- **A17** COMMENT, `arrange/arrangements.ts, arrange/nudge.ts, media/transport.ts`, 45 lines, low. arrangements 84-96, 624-632, 678-684; nudge 24-33, 141-148; transport 80-93
- **A18** BUG, `ui/clean/clean.ts:2521-2527`, 0 lines, low. drip() pushes a mote at vp.toScreen() without adding vp.left/vp.top; every other mote is in window coordinates (webMotes() 4038-4040 adds them, drawMist subtracts them). Input: a #viewport that does not start at 0,0. Wrong result: drips drawn off by that offset. Nothing shows today, #viewport is at 0,0
  - *HOLDS, 0 lines.* Real but silent: #viewport is `position: fixed; inset: 0 0 var(--dock) 0`, so left and top are always 0. Consistency, not a visible bug.
- **A19** DUP, `ui/clean/clean.ts:654-669, 4509-4512`, 17 lines, low. startClean() resets about 14 session variables stopClean() has reset, and startMusic() repeats stopMusic()'s
  - *HOLDS, 16 lines.* stopClean() has reset them already. `rng`, `tickAt` and `tiltMax` take new values at the start and stay.
- **A20** IMPOSSIBLE, `ui/clean/mess.ts:117-128; clean.ts:3610, 3620`, 14 lines, low. robotEats() and PieceAt always answer yes in the app: 'hand' is passed by tests/clean.test.js:1610-1626 only
  - *HOLDS, 12 lines.* Every loose and card piece is debris, so both calls are always true. Three assertions in clean.test.js go too.
- **A21** DEAD, `ui/clean/mess.ts:500-502`, 3 lines, low. emptyField()
  - *HOLDS, 3 lines.* Tests only.
- **A22** DEAD, `ui/clean/mess.ts:15-17, 42, 46-...`, 3 lines, low. the `label` of every MESS and TOOLS row (21 places, mostly inside a longer line): nothing reads one
  - *PARTLY, 1 lines.* Never read, true, but the labels sit inside lines that stay; only the type's line goes.
- **A23** DEAD, `ui/clean/mess.ts:900, 1017`, 2 lines, low. TrackPlan.side
  - *HOLDS, 1 lines.* The local `side` stays, it places the print; only the field goes.
- **A24** OVERBUILT, `ui/clean/clean.ts, mess.ts TUNING.webPerCard`, 3 lines, low. the limit is 1 and a Map counts to it; a Set would do
  - *HOLDS, 2 lines.* Limit is 1. The knob is named in a test.
- **A25** WRAP, `ui/clean/clean.ts:2320-2321, 3770-3806`, 5 lines, low. liveState(), and tossIn()/tossNode() split in two for one caller
  - *HOLDS, 5 lines.* Pass-throughs. clean.test.js:1790 matches the text.
- **A26** IMPOSSIBLE, `ui/clean/mess.ts:597`, 1 lines, low. last return of jetRow(), past a loop that always returns
  - *PARTLY, 1 lines.* Wrong line: TypeScript needs the return at 597. Line 586 is the spare one, the loop and 597 give the same answer without it.
- **A27** DUP, `ui/clean/clean.ts:3160, 3260, 3651`, 10 lines, low. "nearest screen edge" worked out three times
  - *PARTLY, 3 lines.* Three lists of four edges, but each carries different things (a walk direction, an entry point, a turn). Little is really shared.
- **A28** DUP, `ui/clean/clean.ts:2972; art.ts:1949, 1997; mess.ts:976`, 12 lines, low. the sagging-thread curve formula four times
  - *HOLDS, 10 lines.* Same quadratic four times; art.ts bend() is the one to export.
- **A29** DUP, `ui/clean/clean.ts:915; art.ts:1223-1231; intro.ts:82-88; grime-lab.ts:123-128`, 20 lines, low. (old) four small SVG/element builders, and createElement+className runs, beside util.ts makeEl()/div()
  - *PARTLY, 12 lines.* art.ts rounds its numbers and grime-lab adds text, so those two builders stay in part.
- **A30** DUP, `ui/clean/clean.ts:2916, 4411`, 2 lines, low. querySelector('.item[data-id=...]') although nodeFor(id) is imported
  - *PARTLY, 0 lines.* nodeFor() also answers for cards taken off the page, which is harmless here. Shorter lines, not fewer.
- **A31** DEAD, `ui/clean/intro.ts:347`, 1 lines, low. date.style.filter = '' : nothing sets that filter
  - *HOLDS, 1 lines.* The only filter in intro.ts is on the reel, not on the date.
- **A32** OVERBUILT, `ui/clean/art.ts:863-864, 947, 965-970`, 12 lines, medium. LOOK's `bands` and `poster` are 0 for every grime; only the lab bench moves them
  - *PARTLY, 12 lines.* Zero for the game, but both are sliders and presets of the grime bench, so this only follows from A33.
- **A33** OVERBUILT, `ui/clean/grime-lab.ts PRESETS, buildCompare, DEAL_REDESIGN, LOOK_BLURB; web/lab-grime.html`, 130 lines, medium. the bench still carries the two rejected looks and a side-by-side view of them. The maintainer decides: it is a bench
  - *PARTLY, 130 lines.* Not dead: the side-by-side view is the bench's opening mode, and `under()`, applyPreset() and three buttons rest on PRESETS. Owner's call, as A says.
- **A34** COMMENT, `ui/clean/clean.ts`, 700 lines, low. of 1,702 comment lines. 1613-1619 and 1943-1962 tell what an earlier version did; 51-91 repeats the header; 3926-3942 says the code
- **A35** COMMENT, `ui/clean/art.ts, mess.ts, intro.ts, konami.ts, grime-lab.ts`, 637 lines, low. of 1,646. art.ts 1077-1081, 2032-2040 (history); mess.ts 387-411, 631-651 (tuning diary); intro.ts 196-199 contradicts itself; grime-lab.ts 199 stale
- **A36** DUP, `ui/editor/view.ts:900, 907-914`, 7 lines, low. (old) button() builds the svg/use pair by hand; util.ts icon() does it
  - *HOLDS, 6 lines.* icon() makes the same nodes. The callers pass `assets/icons.svg#...`, so the names passed change too.
- **A37** IMPOSSIBLE, `ui/editor/view.ts:321, 1143, 1268, 1708`, 3 lines, low. typeof guards for ResizeObserver, PointerEvent and animate, all under the Safari 15.0 floor
  - *HOLDS, 3 lines.* No mounted editor in tests; every floor browser has all three.
- **A38** DEAD, `ui/editor/model.ts:119, 696-724; markdown.ts:297`, 6 lines, low. emptyDoc() and the matchCase option (tests only); case 'sp' repeats case 'p'
  - *PARTLY, 5 lines.* emptyDoc() is a test helper (editor-model.test.js:174, 284) and stays or moves there. Nobody, tests included, passes matchCase. The 'sp' case folds into 'p'.
- **A39** COMMENT, `ui/editor/view.ts, markdown.ts`, 40 lines, low. the folder is otherwise clean
- **A40** BUG, `ui/snapshot.ts:486-487`, 0 lines, low. casts() has its own list of types with no card shadow, and it lacks 'drawing', 'archive' and 'folder' (canvas/items.ts:1563 NO_TWIN has them). Input: export a board holding a pen drawing or a zip card as a picture. Wrong result: a grey rectangular card shadow behind it that the board does not draw. Fix: use one list
  - *HOLDS, 0 lines.* Bug, confirmed by reading: casts() draws the card shadow for every type not in its own list; items.ts NO_TWIN and cards.css both say drawing, archive and folder have none. Not seen on screen.
- **A41** BUG, `ui/feed.ts:456-471, 1396-1415`, 0 lines, medium. on the phone Feed, a changed card keeps its old tile. The 'item' handler repaints only the fit, a note's paper colour and an unread photo, and ensureTile() reuses the tile. Input: in the Feed, hold a photo, Edit picture, make it greyscale, Apply (or rename a file, recolour a swatch). Wrong result: the tile shows the old picture/name until it is scrolled far away and back. Found by reading, not run
  - *HOLDS, 0 lines.* Bug, confirmed by reading: writeTileFit() only sets the fit, relayoutIfReshaped() only moves the tile, and fillTile() runs only when a tile is built. The Edit picture row is not hidden on a phone. Not seen on screen.
- **A42** DEAD, `ui/feed.ts:71, 74-96, 691-697, 797-805, 1410`, 30 lines, low. Tile.span, Tile.measured and Tile.ratio are written and never read; hintSpan() 1327-1333 does the work
  - *HOLDS, 28 lines.* The one `t.span` read left (feed.ts:1307) is on a Slot; its Sizable type keeps the field, Tile loses it.
- **A43** DEAD, `ui/feed.ts:252`, 3 lines, low. initFeed()'s first parameter, and resizeObs/mastheadObs which are only assigned
  - *HOLDS, 3 lines.* One caller, main.ts.
- **A44** DUP, `ui/feed.ts:930-935; viewer.ts:1200-1204, 1230-1234`, 8 lines, low. the brightness/contrast/saturate string built by hand; board-model.ts adjustFilter() returns it
  - *HOLDS, 8 lines.* adjustFilter() returns the same string.
- **A45** DUP, `ui/feed.ts:1067-1068, 1241, 1355, 1382, 1738, 1804`, 8 lines, low. paintNoteSheet()'s lines again, the column-width formula three times, gridTop twice
  - *HOLDS, 6 lines.* Same sums, small helpers needed.
- **A46** IMPOSSIBLE, `ui/feed.ts:476, 494, 1618, 1687, 1713, 1871`, 6 lines, low. typeof guards for requestAnimationFrame, the observers and animate; fillCard() uses ResizeObserver unguarded
  - *HOLDS, 4 lines.* Mostly conditions inside lines that stay.
- **A47** COMMENT, `ui/feed.ts`, 260 lines, low. of 738. 143-158, 306-321, 1061-1068, 1281-1292 are history or say the code
- **A48** COMMENT, `ui/snapshot.ts`, 280 lines, low. of 691. 2044-2053 "The style tile is not here any more"; 852-860, 1625-1641 stories; 1880-1899 says boardThumb twice
- **A49** DUP, `ui/snapshot.ts:264, 371-398, 870-871, 1248-1255`, 13 lines, low. metaStr is util str(); the hidden measuring div twice; clipFace() by hand; describeCard() copies canvas/renderers.ts:2010-2024 and says so
  - *HOLDS, 11 lines.* Next to B192 (hashAt and pixelHash in the same file), not the same lines.
- **A50** WRAP, `ui/snapshot.ts:311-313, 400`, 4 lines, low. fontOf() and readRadius()
  - *HOLDS, 4 lines.* One-line functions.
- **A51** IMPOSSIBLE, `ui/snapshot.ts:1531, 1539-1541`, 3 lines, low. a set against repeated connections; board-model.ts:416 already drops them on every load
  - *HOLDS, 3 lines.* board-model.ts drops repeats on load and the writers check for the pair first.
- **A52** DEAD, `ui/menu.ts:204, 227, 228, 772; commands.ts:12, 651`, 5 lines, low. MenuCommands raise, lower, selectionHasStackOverlap are never called by the menu, and the last one has no caller in the app at all (tests/state-sticky.test.js calls the function in stacking.ts); titleEntries()'s two unused parameters
  - *HOLDS, 4 lines.* The menu calls none of the three; commands.raise and lower stay, input.ts uses them.
- **A53** WRAP, `ui/menu.ts:12-13`, 2 lines, low. icon re-exported from util for six modules
  - *HOLDS, 2 lines.* Six imports change.
- **A54** DUP, `ui/menu.ts:1196-1223`, 9 lines, low. fenceTintEntries() and noteTintEntries() build the same rows
  - *HOLDS, 8 lines.* Same rows, the fence one adds None.
- **A55** COMMENT, `ui/menu.ts`, 70 lines, low. of 457. 1048 and 1144 are doc comments sitting over the wrong function
- **A56** DUP, `ui/viewer.ts:245-250, 1285-1290`, 9 lines, low. (old) a hand-made menu toggle where menuButton() exists; a note's words read by hand where noteWords() exists
  - *HOLDS, 9 lines.* menuButton() and noteWords() do both jobs.
- **A57** IMPOSSIBLE, `ui/viewer.ts:451, 468, 617, 664, 709, 744, 817, 884`, 5 lines, low. typeof animate guards, focus?.(), load?.()
  - *HOLDS, 4 lines.* The guards are for browsers under the floor. The showModal one stays, as A says.
- **A58** DUP, `ui/viewer.ts:291-295, 318-322, 633`, 3 lines, low. three 'close' and two board:load listeners; a querySelectorAll loop over one id
  - *HOLDS, 2 lines.* The listener that raises boardGen has to stay ahead of the one that closes.
- **A59** COMMENT, `ui/viewer.ts`, 110 lines, low. of 405. 1171-1182, 1212-1216, 798-806
- **A60** DEAD, `ui/latex.ts:1373-1375, 1535, 1654`, 6 lines, low. table rows shadowed by an earlier case, and opts.today, which only tests pass
  - *PARTLY, 2 lines.* textcolor, colorbox and Call do always return before WRAP, but they sit in lines shared with live commands. opts.today is how latex.test.js gets the same date every day: keep.
- **A61** DUP, `ui/latex.ts`, 60 lines, low. createElement + className + append runs that util makeEl() shortens
  - *PARTLY, 45 lines.* 56 places set a class after createElement, one line saved each, and some set more than makeEl() takes.
- **A62** WRAP, `ui/pigments.ts:8-13`, 4 lines, low. re-exports of PALETTE_TOKENS, contrast, hex, oklch from color.ts and board-schema.ts, for appearance.ts, three tools and tests
  - *HOLDS, 4 lines.* Written down as deliberate; three tools, appearance.ts and a test change their import.
- **A63** OVERBUILT, `ui/pigments.ts:514, 695, 805`, 3 lines, low. two tuning constants that are 1 and are multiplied in
  - *HOLDS, 3 lines.* Both constants are 1. bolden() is exported for a tool and stays.
- **A64** DUP, `ui/pigments.ts:1120-1128, 1140-1148, 521 and 343`, 7 lines, low. the end of paletteFromAccent() and neutralPalette(); one scoring formula twice
  - *HOLDS, 5 lines.* The last five lines are the same in both.
- **A65** IMPOSSIBLE, `ui/pigments.ts:1461-1492`, 5 lines, low. typeof createImageBitmap/fetch/document guards. OffscreenCanvas's must stay (Safari 16.4)
  - *HOLDS, 3 lines.* Tests never reach samplePixels(). The fall-back to an <img> stays for a decode that fails.
- **A66** COMMENT, `ui/pigments.ts, latex.ts`, 445 lines, low. of 982. pigments 107-124, 366-379, 488-513, 679-717 are tuning diaries
- **A67** BUG, `ui/darkroom.ts:743-767`, 0 lines, low. refitCard() treats x/y as a card's corner; they are its centre. Input: grid off, a 400 by 400 photo card, crop to 16:9, Apply. Wrong result: the card moves about 67 left and 50 up/down instead of staying where it is. Fix: x: it.x, y: it.y
  - *HOLDS, 0 lines.* Bug, confirmed: geometry.ts says a 400 by 400 item at 0,0 spans -200 to 200, so x/y is the centre, and refitCard's sum puts the 16:9 card at -66.5, 50. The later pass keeps that wrong centre.
- **A68** DUP, `ui/darkroom.ts:733-767, 689-698`, 38 lines, medium. the whole of refitCard(): canvas/picture-shape.ts:initPictureShapes() now fits a card to its picture after every crop and turn. Taking it out also fixes A67. Check the Timeline step and the grid case first
  - *WRONG, 0 lines.* picture-shape.ts skips every card when the board snaps to the grid (`snap && !grid` at line 80, and its 'item' listener never passes grid). There refitCard() is the only thing that reshapes a cropped card. Fix A67 with two words instead.
- **A69** BUG, `ui/darkroom.ts:476-538`, 0 lines, low. the "working" look never comes off when a cut-out is stopped. Input: press Cut out, press it again before the model answers. Wrong result: the picture keeps pulsing with the wait cursor, also for the next picture opened, until some cut-out finishes. `mine !== cutoutRun` returns before the class is removed
  - *HOLDS, 0 lines.* Bug, confirmed by reading: one add, one remove, and the way out for a stopped cut-out raises cutoutRun without removing the class. Nothing resets it when the box closes.
- **A70** BUG, `ui/documents.ts:293-296`, 0 lines, low. on() counts only w:val="0" as off. Input: a .docx with <w:u w:val="none"/> or <w:b w:val="false"/>, both of which Word writes. Wrong result: the text is shown underlined or bold
  - *HOLDS, 0 lines.* Bug, confirmed by reading: only "0" counts as off; "false", "off" and an underline of "none" all read as on.
- **A71** BUG, `ui/documents.ts:733`, 0 lines, low. a quote mark in the middle of a CSV field starts a quoted field. Input: `5" pipe,3` then `7" pipe,4`. Wrong result: the two rows become one cell. Only a quote at the start of a field should open one
  - *HOLDS, 0 lines.* Bug, reproduced in Node: `5" pipe,3` and `7" pipe,4` come back as one row, ["5 pipe,3\n7 pipe","4"].
- **A72** SWALLOW, `ui/fonts.ts:165`, 0 lines, low. addFontFiles(files).catch(() => {}): when a dropped font cannot be stored, nothing is said and nothing is logged. The four syncFonts().catch() calls guard a promise that cannot reject
  - *HOLDS, 0 lines.* True.
- **A73** BUG, `ui/library.ts:770-789`, 0 lines, low. desktop only: deleting several boards at once words the message after the first one. Input: pick one board in the boards folder and one from elsewhere, Delete. Wrong result: "Moved 2 boards to the bin" though the second only left the list
  - *HOLDS, 0 lines.* Bug, confirmed by reading: removal(going[0]) picks the words for the whole list. Small.
- **A74** COMMENT, `ui/settings-schema.ts`, 450 lines, low. of 773: the worst file. 678-689 "No status line here, and there was one"; 786-796 "it was for one revision"; 964-970 where Volume went; 1195-1206; 1219-1236
- **A75** DEAD, `ui/settings-schema.ts:141-144, 186-187, 205, 1394; panel.ts:550, 642-664, 766, 812`, 30 lines, low. schema options no control uses: a picker's `cycle` with its two arrow buttons, a range's `outText` and `format`, a hint's `html`; sectionsFor() is for tests only
  - *HOLDS, 31 lines.* No control has cycle, outText, format or html. 22 more lines go in sidebar.css:540-561. sectionsFor() is a one-line test helper.
- **A76** WRAP, `ui/panel.ts:10-11, 382-384, 486-497`, 8 lines, low. one module imported on two lines, buildControl()'s unused parameter and middle step, foldBody()'s fallback for a fold with no body
  - *HOLDS, 7 lines.* buildFold() always makes .fold-body.
- **A77** COMMENT, `ui/panel.ts`, 130 lines, low. of 327. 237-255, 263-276, 353-359, 577-584
- **A78** DEAD, `ui/playlist.ts:154-155`, 3 lines, low. initPlaylist() takes a viewport and a header style and uses neither
  - *HOLDS, 3 lines.* One caller.
- **A79** OVERBUILT, `ui/playlist.ts:63-65, 349-350, 565`, 5 lines, low. `reorderable` is true for both lists, and `scroller` is never null
  - *HOLDS, 5 lines.* Both lists are made with reorderable: true and the container as scroller.
- **A80** IMPOSSIBLE, `ui/playlist.ts:619, 1111-1112, 1221`, 4 lines, low. a hand-made CSS.escape for browsers without one, setPointerCapture?.(), typeof ResizeObserver; library.ts uses CSS.escape bare
  - *HOLDS, 3 lines.* Safari 15 has all three.
- **A81** DUP, `ui/playlist.ts:733-771; tour-edit.ts:679-682, 830-858`, 22 lines, low. (old) motionMs(), settle() and the slide home, near enough the same in both lists
  - *PARTLY, 14 lines.* The settle animation is shared, but the two measure differently (a drop in one direction against two boxes), and slideFrom() has no twin.
- **A82** DUP, `ui/playlist.ts:1236-1332; nowplaying.ts:314-366, 499-508`, 35 lines, medium. the seek line's paint, follow loop, listeners and icon buttons twice over one queue player
  - *PARTLY, 18 lines.* The sum, the loop and the events match; the bar also feeds the system's player and screen readers and looks up its length another way.
- **A83** DUP, `ui/playlist.ts:109-129; web/assets/icons.svg`, 10 lines, low. inline drawings of play, close, grip and grid that the icon sheet has as i-tl-play, i-close and others; tour-edit.ts and drawer.ts use the sheet
  - *PARTLY, 3 lines.* Only the cross is the same drawing. The sheet has no grip, its grid is nine dots, and the play mark was moved on purpose for its round button. Swapping those changes the look.
- **A84** COMMENT, `ui/playlist.ts, wallpaper.ts, wallpaper-editor.ts, collage.ts`, 75 lines, low. mostly fine and short
- **A85** WRAP, `ui/wallpaper.ts:465-477`, 4 lines, low. held() only calls underSidebar()
  - *HOLDS, 4 lines.* One name for one question.
- **A86** DUP, `ui/wallpaper.ts:478-484, 724-729, 865-872, 909-914`, 12 lines, low. util.ts already has the ms parse (cssMs) and reducedMotion(); the filters are built by hand beside svgEl()
  - *PARTLY, 6 lines.* slideOutMs() reads a computed transition, not a token, so cssMs() does not fit as it is. svgEl() is used already in most of the filters.
- **A87** IMPOSSIBLE, `ui/wallpaper.ts:124, 145`, 2 lines, low. typeof ResizeObserver and matchMedia
  - *HOLDS, 2 lines.* No test calls either path.
- **A88** LEGACY, `ui/board-actions.ts:40-56`, 16 lines, low. ActionsViewport and GeomRow stand in for types "not yet exported due to migration pragma". canvas/viewport.ts:537-603 declares every one of the fields, and layout.ts:30 exports GeomSnap, so four casts go too
  - *HOLDS, 16 lines.* Viewport declares all eight fields and snapshotGeom() already returns GeomSnap[]. The best find of its kind.
- **A89** DUP, `ui/board-actions.ts:834-856, 1006-1020`, 14 lines, medium. the walk that carries stuck notes to their hosts, twice
  - *HOLDS, 13 lines.* Same walk. One reads the note's old place and the other the live one, which is the same then, since riders have not moved.
- **A90** COMMENT, `ui/board-actions.ts`, 220 lines, low. of 408. 524-526 tells how a doc comment once stood in the wrong place; 407-411; 544-560; 602-615; 858-873
- **A91** WRAP, `ui/drawer.ts:664-671`, 7 lines, low. noteText() only calls noteWords(item.meta)
  - *HOLDS, 7 lines.* One caller.
- **A92** IMPOSSIBLE, `ui/drawer.ts:660, 786, 982; timeline-view.ts:88, 232, 292; tour-edit.ts:836, 855`, 5 lines, low. typeof animate/ResizeObserver, load?.(), setPointerCapture?.()
  - *PARTLY, 2 lines.* All removable, but nearly all are parts of conditions.
- **A93** COMMENT, `ui/drawer.ts, timeline-view.ts`, 190 lines, low. of 594. drawer 566-571, 764-771; timeline-view 541-548, 829-838, 932-933 (a note about code that is gone)
- **A94** WRAP, `ui/timeline-view.ts:302, 401-402`, 3 lines, low. pauseTimeline() only calls pause(); --ease read by hand beside readToken()
  - *HOLDS, 2 lines.* --
- **A95** DUP, `ui/tour-edit.ts:242-261, 384-386, 500-502, 727, 770, 808`, 10 lines, low. "what the selection can do" worked out twice, the list of chips filtered three times, two button builders
  - *HOLDS, 8 lines.* Same three lines twice, the chip filter three times.
- **A96** COMMENT, `ui/tour-edit.ts, inventory.ts, library.ts`, 270 lines, low. of 700. inventory 383-436 argues each line of the report; tour-edit 387-391, 1-3
- **A97** DUP, `ui/inventory.ts:645-650, 837-857; library.ts; tour-edit.ts; fonts.ts:188-204`, 90 lines, low. createElement + className runs that util makeEl()/div() shorten; inventory also has size() and does not use it at 648
  - *PARTLY, 70 lines.* 74 places in the four files set a class after createElement, one line each.
- **A98** DEAD, `ui/library.ts:70`, 2 lines, low. libraryOpen
  - *HOLDS, 2 lines.* One hit in the whole repository.
- **A99** DEAD, `ui/inventory.ts:47-48, 190, 202, 224`, 6 lines, low. InventoryAsset.orphan is `held === null`, and Inventory.assets is read by tests only
  - *PARTLY, 4 lines.* orphan goes. `assets` is the total three tests check the other numbers against.
- **A100** IMPOSSIBLE, `ui/inventory.ts:343; library.ts:183`, 2 lines, low. typeof document === 'undefined' in a function that opens a sheet on a press
  - *HOLDS, 2 lines.* No test opens either. credits.ts and shortcuts.ts have the same line.
- **A101** DUP, `ui/appearance.ts:323-327, 347-351, 556-560, 772-776`, 10 lines, low. the loop that writes a sheet of colours, four times
  - *HOLDS, 9 lines.* Same five lines four times.
- **A102** WRAP, `ui/appearance.ts:36`, 2 lines, low. export { WHIMSY }
  - *HOLDS, 2 lines.* No importer.
- **A103** IMPOSSIBLE, `ui/appearance.ts:221, 410, 605`, 4 lines, low. typeof document/window === 'object' after line 85 has already read document at load
  - *HOLDS, 3 lines.* Line 85 needs a document at load.
- **A104** DUP, `ui/appearance.ts:47-64; fonts.ts:57-117`, 8 lines, low. the shipped faces and their font stacks listed in both
  - *HOLDS, 8 lines.* The eight display faces are the header list in the same order; the import makes no cycle.
- **A105** COMMENT, `ui/appearance.ts`, 85 lines, low. of 229. 770-771 points at a loop in setPalette() that is not there; 542 "debug wallpaper switch" is no longer debug
- **A106** COMMENT, `ui/darkroom.ts, fonts.ts`, 165 lines, low. of 492. fonts 578-579 says cleanFamily() is shared with the filename reading; it is not
- **A107** DUP, `ui/fonts.ts:343-347, 432, 520-531, 580-588, 605-609, 194, 229, 240, 255`, 18 lines, low. the inflate step twice, two name cleaners, a one-line findFvar(), the same fallback stack written four times
  - *PARTLY, 9 lines.* The inflate step is shared. The two name cleaners are not the same: one drops a symbol, the other turns it into a space, so font names would change.
- **A108** IMPOSSIBLE, `ui/markdown.ts:741-745`, 5 lines, low. an else no match reaches, and a guard against an empty match its own comment says cannot happen
  - *HOLDS, 5 lines.* Every branch of the pattern sets a group that is tested, and none can match nothing.
- **A109** DUP, `ui/documents.ts:341-345, 406-410, 617-621, 870-873`, 9 lines, low. the same picture element built four times; urlFor()'s mime parameter nobody passes
  - *HOLDS, 9 lines.* --
- **A110** COMMENT, `ui/markdown.ts, documents.ts, mobile-header.ts`, 100 lines, low. of 535. markdown 491-501; documents 377-379, 801-813
- **A111** DEAD, `ui/mobile-header.ts:35-40, 378-384, 415-417`, 4 lines, low. WeightControl's input and out: only set() is used
  - *HOLDS, 4 lines.* Only set() is called.
- **A112** IMPOSSIBLE, `ui/mobile-header.ts:184, 559, 588`, 3 lines, low. typeof ResizeObserver, createRange, requestAnimationFrame in code only a page reaches
  - *HOLDS, 3 lines.* --
- **A113** DUP, `ui/nowplaying.ts:13 and 22, 241-242, 415-427, 596-604`, 12 lines, low. (old) str() by hand twice, trackTitle() by hand, one module imported twice; openPlaylist() is a near copy of the playlist command (commands/view.ts:137-153)
  - *PARTLY, 5 lines.* The import and the two str() yes. openPlaylist() closes the lens on a second press and never says "Back to the canvas"; the command does the opposite.
- **A114** COMMENT, `ui/nowplaying.ts`, 95 lines, low. of 210. 347 names a file that has moved; 122-129, 429-442
- **A115** BUG, `ui/search.ts:170`, 0 lines, low. turning the wheel over the results list shuts Find. The window's wheel listener closes whatever it is over. Input: search something with 12 or more matches in a window about 900 px high or less, so the list (menu.css:41-45, overflow-y auto, max-height 46vh or 420px) has to scroll, and turn the wheel over it. Wrong result: Find closes and the rows below cannot be reached by wheel. ui/menu.ts:358 has the test for "inside my own panel" that this one lacks. Read, not run
  - *HOLDS, 0 lines.* Bug, confirmed by reading: the listener has no test for its own list and nothing stops the event first. Not run in a browser.
- **A116** DUP, `ui/search.ts:161-194`, 10 lines, medium. the "same press closed it" memory (dismissedBy, DISMISS_MS) written again; ui/menu.ts justDismissed() is that
  - *PARTLY, 5 lines.* Same idea, but menu.ts keeps its memory private to menus and Find is not one; it has to be made shareable first.
- **A117** DUP, `ui/toolbar.ts:19; sidebar.ts:286; palette.ts:131`, 3 lines, low. (old) camel() three times
  - *HOLDS, 2 lines.* One stays, in util.ts.
- **A118** DUP, `ui/toolbar.ts:119-136; palette.ts:156-173`, 9 lines, medium. the bar read off into rows twice (which button counts as shown, its icon, its pressed state)
  - *PARTLY, 5 lines.* Only which button counts and its icon are shared; the palette adds the key, the flyouts and the short name.
- **A119** DUP, `ui/toolbar.ts:319, 359`, 1 lines, low. isArmed and connectArmed are one function under two names
  - *HOLDS, 2 lines.* --
- **A120** WRAP, `ui/hud.ts:14-20; scalebar.ts:11`, 8 lines, low. HudViewport and ScaleViewport add fields class Viewport already declares; the comment on the first says it could go
  - *HOLDS, 8 lines.* Viewport declares all three; the comment admits it.
- **A121** WRAP, `ui/conn-chip.ts:11-12, 38-43`, 7 lines, low. a type re-export nobody imports, and two constants that rename CONN_DIRECTIONS and CONN_STYLES
  - *HOLDS, 7 lines.* --
- **A122** WRAP, `ui/sidebar.ts:73, 283-284; zoom-pan.ts:29; overlays.ts:106; palette.ts:89`, 6 lines, low. clear = () => restore(); buildPanel re-exported though everyone takes it from panel.ts; `--ease` read by hand where util readToken() does it; recent() returns a variable
  - *HOLDS, 6 lines.* boot-order.test.js reads the names out of main.ts, not here.
- **A123** LEGACY, `ui/sidebar.ts:35-39, 165`, 5 lines, low. the old key 'mbrd.boardMode' is wiped at every start
  - *HOLDS, 5 lines.* Only cleans up. Harmless either way.
- **A124** DUP, `ui/legacy-color.ts:176-193`, 10 lines, low. the mixing sum of evaluate() written out again for BLENDS; evaluate() can be given the same three parts
  - *HOLDS, 8 lines.* One skips a clear result and the other returns it, one check stays.
- **A125** DUP, `ui/capture.ts:211-217, 235-241`, 5 lines, low. "draw a picture no bigger than this" twice in one file
  - *HOLDS, 5 lines.* --
- **A126** DUP, `ui/wallpaper-picker.ts:203-212; wallpaper-tray.ts:78-86`, 7 lines, low. the same load-as-it-scrolls-in observer
  - *HOLDS, 7 lines.* --
- **A127** DUP, `ui/credits.ts:16-24, 45; shortcuts.ts:109-127`, 6 lines, low. (old, half fixed) two sheets still wire their backdrop and close button by hand; ui/dialog.ts openModal() does it for the other boxes
  - *PARTLY, 3 lines.* openModal() plays a sound and wires itself on every opening; both sheets are wired once and Credits closes silently. Not a straight swap.
- **A128** DUP, `ui/sticker-window.ts:35-36, 342, 393; playlist.ts:123-124`, 4 lines, low. a close cross drawn inline though icons.svg has i-close; bare pointer capture and release though util.ts has the safe pair
  - *HOLDS, 4 lines.* Same cross. The size and stroke come from CSS, look at both after.
- **A129** DUP, `ui/flyout.ts:238; menu.ts:1194`, 1 lines, low. the four note sheet names in both
  - *HOLDS, 1 lines.* menu.ts must export it: the other way round makes an import cycle.
- **A130** DUP, `ui/export-options.ts:79-106, 147-158`, 8 lines, low. six mark boxes looked up, tested, put in a record and read back one by one, though MARKS lists them
  - *PARTLY, 5 lines.* The look-ups need their own null check.
- **A131** DUP, `ui/search.ts, sticker-window.ts, sound-lab.ts, fence-prompt.ts, board-path.ts, conn-chip.ts`, 30 lines, low. createElement + className + textContent runs beside makeEl()/div()
  - *PARTLY, 14 lines.* 14 such places in the six files.
- **A132** DEAD, `ui/jpeg.ts:115`, 1 lines, low. LUMA_BASE is a second name for Q_LUMA, for tests/jpeg.test.js only
  - *HOLDS, 1 lines.* Export Q_LUMA itself.
- **A133** IMPOSSIBLE, `ui/toolbar.ts:184; sticker-window.ts:452; overlays.ts:105; idle.ts:56; board-path.ts:37; sidebar.ts:50; controls.ts:111`, 4 lines, low. typeof guards for requestAnimationFrame, animate, performance and matchMedia, setPointerCapture?.()
  - *PARTLY, 1 lines.* Parts of conditions; only the clock in idle.ts is a line.
- **A134** TYPES, `ui/board-view.ts:67-70`, 3 lines, low. an inline type and a comment about a "migration pragma" that is gone
  - *HOLDS, 3 lines.* No pragma is left anywhere.
- **A135** SWALLOW, `ui/appearance.ts:473`, 0 lines, low. recolourFromBoard().catch(() => {}): when the person asked for the colours and the extraction throws, nothing is said or logged
  - *HOLDS, 0 lines.* True.
- **A136** COMMENT, `ui/hud.ts, toolbar.ts, sticker-window.ts, flyout.ts`, 205 lines, low. of 480. flyout 226-236, 246-256 (which also says these are the connection menu's five colours; menu.ts:1239 has a different five), 277-289; hud 70-71, 266-271, 274-282, 294-300; sticker-window 184-191; toolbar 254-273
- **A137** COMMENT, `ui/board-title.ts, conn-chip.ts, color-picker.ts, sidebar.ts, board-view.ts`, 190 lines, low. of 380. board-title 78-94, 135-141, 49% of the file is comment; conn-chip 250-257; sidebar 192-200 tells what two buttons used to do; color-picker 110-120
- **A138** COMMENT, `the other 52 files`, 140 lines, low. of about 1,450, mostly short and useful. zoom-pan 31-51, leaving 47-54, controls 6-7 sits over the import and not over field()

### B: the rest of web/assets/js

- **B1** BUG, `canvas/input.ts:1906-1912 with canvas/pen.ts:145-155`, 0 lines, low (medium to test by hand). The whole live stroke is outlined again for EVERY coalesced pointer sample, not once a frame: extendStroke() ends in drawLive(), and drawLive() maps and outlines all points so far. Cost per frame = points so far x samples per frame. Measured outlinePts() alone (this PC, node): about 1 ms at 500 points, 5-8 ms at 2,000, 7-45 ms at 4,000 (Softish 26, Harsh 45, highlighter 80). A 1000 Hz mouse sends about 16 samples a frame, so at 2,000 points (2 seconds of drawing) one frame needs about 80 ms or more; a 240 Hz stylus gets there in 8-15 seconds. The line lags further behind the longer the stroke is. Total cost grows with the square of the point count. Smallest fix: extendStroke() only pushes points; input.ts calls one draw after the loop (export drawLive, or draw when extendStroke is told it is the last sample). 3 lines.
  - *HOLDS (ran), milder, 0 lines.* drawLive() runs once per coalesced sample: 16 outlines a frame cost 15 ms at 500 points, 29-39 ms at 2,000, 42-70 ms at 4,000. About half of B's figures, still over a frame
- **B2** BUG, `canvas/strokes.ts:138-166`, 0 lines, low. settle() on lift blocks the main thread on a long scribble. simplify() is up to points squared, and settle() starts over from ALL original points at each doubled tolerance (up to about 9 passes). Measured with a back-and-forth mouse scribble (16 samples a swing), unstep() + settle(): 6,000 points 0.1 s, 12,000 points 0.6 s, 24,000 points (24 s of a 1000 Hz mouse, 100 s of a 240 Hz stylus) 6.9 s. On a phone times 4-6. The 4 s test case is a perfect zigzag, the worst input there is; the app smooths first with unstep(), so real strokes sit well below it but not at zero. Second defect in the same loop: when all swings have the same height, one more doubling folds the WHOLE scribble away, because every swing falls under the tolerance at once: 24,000 mouse points became 2 points, a straight line. The drawing the person made is lost on lift (undo cannot bring it back).
  - *HOLDS (ran), 0 lines.* a 12,000-point stroke came back with 1,501 points, a 24,000-point one with 2, after 3.6 s
- **B3** BUG, `canvas/matte-worker.js:53-81`, 0 lines, low. load() keeps a REJECTED promise for good. If the first background removal runs while the 4.4 MB model cannot be fetched (offline, a dropped connection), every later one in that session fails too, until a reload. Its comment says the promise "resolves to null on failure"; it does not. Fix: clear `session` in a catch.
  - *HOLDS (ran), 0 lines.* with a stubbed runtime and one failed fetch, the second job answers the same error and makes no second fetch; matte.ts keeps the worker after an answered error
- **B4** DEAD, `canvas/farlands.ts:79-82`, 5 lines, low. resetFarLands() has no caller
  - *HOLDS, 5 lines.* no caller anywhere, by string neither
- **B5** DEAD, `canvas/note-model.ts:97`, 2 lines, low. NOTE_SIZE_STEP has no reader
  - *HOLDS, 2 lines.* no reader
- **B6** DUP, `canvas/embed.ts:280-291 and canvas/brands.ts:34`, 11 lines, low. The Spotify logo path is stored twice, digit for digit, with two different greens (#1ed760, #1DB954). glyph() can use brandFor()/BRANDS.spotify.path
  - *HOLDS, 9 lines.* same path; it is now at embed.ts:306-318, and the brighter green has a written reason, so keep that constant
- **B7** DUP, `canvas/pen.ts:167-181 and canvas/drawing.ts:26-34`, 9 lines, low. Writing an Outline onto a <path> (fill or stroke, width, cap, join) is written twice. One paintOutline(path, o) in drawing.ts, which pen.ts already imports from
  - *HOLDS, 7 lines.* pen.ts also removes the old stroke attribute; the shared one must keep that
- **B8** DUP, `canvas/item-dom.ts:315-316, 459-463, 470-474`, 7 lines, low. data-tint is written three times: buildItem() can call writeNoteTint(), writeFenceLook() can start with it
  - *HOLDS, 5 lines.* on a new element the extra delete changes nothing
- **B9** DUP, `canvas/input.ts:2803-2817 and 3091-3100`, 7 lines, low. "Open this card" (note, title, font, board, else viewer) is a five-way branch written out for double-click and again for Enter. One openCard(id)
  - *HOLDS, 6 lines.* same five branches in the same order
- **B10** DUP, `canvas/input.ts:1632-1633`, 2 lines, low. The title card's double tap repeats isDoubleTap() by hand
  - *HOLDS, 2 lines.* same two constants
- **B11** DUP (old), `canvas/strokes.ts:564-569`, 6 lines, low. segDist() is geometry.ts distToSegment() (goes with B2's fix or stays with it)
  - *HOLDS, 6 lines.* same arithmetic, other argument order
- **B12** DUP (old), `canvas/strokes.ts:553-560`, 8 lines, low. mulberry32 again, see perf/frames.ts and arrange/
  - *HOLDS, 8 lines.* same generator
- **B13** WRAP, `canvas/input.ts:92-104, 1172-1174, 1183`, 18 lines, low. needsSelectionBeforeMove() is `!selected.has(id)` behind a second wrapper; shortcutsSuppressed() is `a || b`; stepNow is baseStep. Exported only so tests/input.test.js can test `||` and `!has`
  - *HOLDS, 15 lines.* the two helpers hold no logic; their tests go too
- **B14** WRAP, `canvas/links.ts:58-59`, 3 lines, low. linkName is bareHost under a second name
  - *HOLDS, 2 lines.* a second name only
- **B15** WRAP, `canvas/grid.ts:553-566, 486-487`, 14 lines, low. originHole() only calls axesVisible() under 12 lines of comment; `still` only renames reducedMotion
  - *HOLDS, 13 lines.* 2 lines of code, the rest is the comment; one sentence about the ring is worth keeping
- **B16** WRAP, `canvas/ghosts.ts:171-175, 88`, 4 lines, low. runHint/setWhimsyLevel pass one call on
  - *HOLDS, 4 lines.* one use each
- **B17** IMPOSSIBLE, `canvas/grid.ts:77, 216, 405; canvas/grain.ts:152; canvas/paper.ts:78`, 3 lines, low. `vp.axisOrigin ? ... : ...` and `vp.mobileScreenRect &&` test for methods every Viewport has; tests/layout.test.js passes a fake that has mobileScreenRect. Check that tests/grid fakes carry axisOrigin first
  - *HOLDS, 0 lines.* no test passes a viewport without them; the lines are shortened, not removed
- **B18** IMPOSSIBLE, `canvas/audio.ts:141`, 0 lines, low. `root.querySelectorAll?.() || []` on an Element
  - *HOLDS, 0 lines.* callers pass elements
- **B19** LEGACY, `canvas/gl-frame.ts:65-73`, 5 lines, low. 'experimental-webgl' is Internet Explorer 11 and the first Edge. No browser that runs this app needs it, and the cast plus SAFETY note go with it
  - *HOLDS, 4 lines.* every browser over the floor knows 'webgl', Android WebView too
- **B20** OVERBUILT, `canvas/mobile-frame.ts:65-72, canvas/viewport.ts:130-150, perf/bench.ts, perf/view-perf.ts`, 30 lines, low. mobilePerfFlags.legacyVars brings back a layout method replaced long ago, only so the profiler can measure the old cost. Ends as a dead comparison (count with the perf section)
  - *PARTLY, 20 lines.* true that only the profiler sets it, but viewport.ts:130-136 says the switches stay on purpose as the regression check. Ask first
- **B21** TYPES, `canvas/item-dom.ts:26-27`, 3 lines, low. ItemLike is Item under a second name, 19 uses
  - *HOLDS, 3 lines.* an alias
- **B22** DUP, `canvas/ghosts.ts:74-85 and ui/settings-schema.ts`, 8 lines, low. The three stop names are kept twice with a 10-line apology. A list in quality.ts or board-model.ts (both layers can read them) needs none
  - *HOLDS, 8 lines.* in fact three copies: ui/look.ts:89 has WHIMSY. ui/ may import the one in canvas/
- **B23** TYPES, `canvas/item-dom.ts:417-434`, 6 lines, low. The title pen is drawn node by node; an `i-pen` icon exists in icons.svg and icon() is imported here. Look at it first, the nib may differ
  - *PARTLY, 10 lines.* the drawing differs: i-pen has another nib and no cross stroke, so the button changes its look
- **B24** COMMENT, `canvas/input.ts`, 260 lines, low. The first 1,900 lines were trimmed already; from 1978 on history came back or stayed. "It used to fall into the pan below..." (2414-2426), "This said 'forty cards land as forty taps' directly above a line that fired exactly once" (2549-2570), "It now does. This called releaseGesture() unchanged" (2655-2666), "There was a `if (!signY) return applyResize(...)` here" (2196-2202), "The stick-target ring moved to canvas/items.ts" (2697-2700). unrail()'s own explanation (472-485) sits on the wrong declaration, the Delta type.
  - *UNSURE, 221 lines.* not opened; B's figure times 0.85, the ratio of the five I opened
- **B25** COMMENT, `canvas/grid.ts`, 130 lines, low. 223-253 (31 lines, with "which this was until v0.743"), 522-532 ("The dots were CSS radial gradients until 2026-09-23"), 351-385, 489-500 ("Three spellings of one tier... is two too many")
  - *UNSURE, 110 lines.* not opened; B's figure times 0.85, the ratio of the five I opened
- **B26** COMMENT, `canvas/ghosts.ts`, 95 lines, low. 142-157 is a doc comment attached to nothing (another follows it), 244-259, 319-326, 334-348
  - *UNSURE, 80 lines.* not opened; B's figure times 0.85, the ratio of the five I opened
- **B27** COMMENT, `canvas/matte-worker.js`, 45 lines, low. 35-line header for a 60-line worker, "The two workers this app already has are classic"
  - *UNSURE, 38 lines.* not opened; B's figure times 0.85, the ratio of the five I opened
- **B28** COMMENT, `canvas/hires.ts 40, grain.ts 30, embed.ts 45, display.ts 25, links.ts 20, item-dom.ts 20, strokes.ts 20`, 200 lines, low. e.g. hires.ts:50-63, embed.ts:145-152 ("`theme=0` was here for a light player and now does the opposite"), links.ts:11-30, grain.ts:111-116 ("It used to go on :root")
  - *UNSURE, 170 lines.* not opened; B's figure times 0.85, the ratio of the five I opened
- **B29** COMMENT, `canvas/items.ts`, 620 lines, low. More comment than code, and the biggest single pile in this slice. Examples: 226-239 plus 243-245 ("it used to fall through byId(null)"), 274-275 ("cullMargin() and its two constants moved to canvas/viewport.ts"), 545-552 (a sentence broken by an old edit: "It is the / Drawn here"), 1089-1109, 1122-1142, 1583-1606 ("it shipped that way because..."), 1929-1979 (50 lines before a 25-line function), 2419-2425
  - *HOLDS, 520 lines.* 1,221 comment lines; 544 of them are past the fourth line of their block. The device-pixel text (56 lines) carries real rules and shrinks to about 15, not to nothing
- **B30** DUP, `canvas/items.ts:641-645, 1526-1548, 2355-2359, 2379-2383, 2404-2408, 79-87, 179-189`, 28 lines, low. "Toggle one class on the card and on its shadow twin" is written eight times. One mark(id, cls, on) and one paintAll(cls, test)
  - *HOLDS, 20 lines.* setHoverLift also refits the caption and one place paints one ring only
- **B31** DUP, `canvas/items.ts:533-540, 747-754, 766-773`, 9 lines, low. showStickTarget, setConnectPick and setConnectAim are the same "one id wears a mark" latch three times
  - *HOLDS, 8 lines.* one is a class, two are attributes
- **B32** DUP, `canvas/items.ts:323-358`, 16 lines, low. Four delegated buttons, each closest() then itemIdFromEvent() then an injected callback. A four-row table [selector, callback]
  - *HOLDS, 12 lines.* the callbacks are set late, so the table must hold functions that read them
- **B33** WRAP, `canvas/items.ts:1110, 2324-2326, 543`, 6 lines, low. buildBudget is `() => quality.build` (under 20 lines of comment), refreshRings is a second name for paintRings
  - *HOLDS, 4 lines.* keep the reason for twelve, it is about the number
- **B34** DUP, `canvas/note-model.ts:70-93`, 12 lines, low. Five "is this one of the names" guards, four with the same SAFETY note. One oneOf(list) maker
  - *HOLDS, 10 lines.* same guard five times
- **B35** DUP, `canvas/model.ts:241-247 and canvas/gl-frame.ts:116-146`, 14 lines, low. Shader compile and link written twice; model.ts's copy swallows the compiler's error text where gl-frame logs it
  - *HOLDS, 12 lines.* model.ts must still set contextDead
- **B36** COMMENT, `canvas/note-model.ts`, 15 lines, low. 459-464 ("The property was `--wash`..."), 441-442
  - *UNSURE, 12 lines.* not opened; B's figure times 0.85, the ratio of the five I opened
- **B37** BUG, `canvas/poster.ts:140-147`, 0 lines, low. One clip whose sampled frames are all one flat colour (an all-black or solid-colour screen recording) sets `blankBrowser = true` for the rest of the session. Every later clip then skips the frame grab (line 54), is told "this browser will not draw a clip onto a canvas", and goes the slow ffmpeg way for its poster. Fix: latch only when a second clip is flat too, or do not latch.
  - *HOLDS (read), 0 lines.* an all-flat clip with canvasReads() true sets blankBrowser, and line 54 then answers null for every later clip
- **B38** DUP (old), `canvas/notes.ts:372-380`, 8 lines, low. Builds the sprite `<svg><use>` by hand; `icon()` in util.ts does it.
  - *HOLDS, 7 lines.* icon() makes the same element
- **B39** DUP, `canvas/notes.ts:1265-1268,1275-1278`, 4 lines, low. The same "fly home, else close" block twice.
  - *HOLDS, 3 lines.* same block twice
- **B40** OVERBUILT, `canvas/notes.ts:962-976,1004-1019`, 14 lines, low. Twelve addEventListener lines and twelve matching removeEventListener lines; one AbortController `signal` does it.
  - *HOLDS, 13 lines.* all pairs match, document.fonts too
- **B41** WRAP, `canvas/notes.ts:151-152`, 2 lines, low. `noteFloor` only calls `noteHeight` with the same two arguments.
  - *HOLDS, 2 lines.* a rename
- **B42** COMMENT, `canvas/notes.ts`, 45 lines, low. Examples: 1022-1023 two doc comments stacked on one function, 396-411, 63-70.
  - *UNSURE, 38 lines.* not opened; B's figure times 0.85, the ratio of the five I opened
- **B43** TYPES, `canvas/playlist-queue.ts:39-51,158-162,281-285`, 16 lines, low. `type Track = Item` under a 12-line history of an argument that "has expired", plus two casts (`playing as Track`, `registeredPlayers() as Iterable`) that change nothing and whose SAFETY notes are no longer true.
  - *HOLDS, 16 lines.* the casts change nothing
- **B44** DUP, `canvas/playlist-queue.ts:219-222,366-374,487-491`, 8 lines, low. Attaching and detaching the ended/error listeners written three times.
  - *HOLDS, 7 lines.* same pair three times
- **B45** COMMENT, `canvas/playlist-queue.ts`, 130 lines, low. Examples: 17-29, 56-94, 172-191, 410-427 ("'Anyway' is the word that changed"), 433-450. History of removed behaviour.
  - *UNSURE, 110 lines.* not opened; B's figure times 0.85, the ratio of the five I opened
- **B46** TYPES, `canvas/paper.ts:34-35`, 2 lines, low. Local Point type equal to geometry.ts Point.
  - *HOLDS, 2 lines.* same type
- **B47** COMMENT, `canvas/paper.ts`, 10 lines, low. 108-113 and header.
  - *UNSURE, 8 lines.* not opened; B's figure times 0.85, the ratio of the five I opened
- **B48** WRAP (old), `canvas/renderers.ts:46-53`, 9 lines, low. Pass-through re-exports of note-model.ts and poster.ts names. The users can import from the real file.
  - *HOLDS, 9 lines.* users: drop.ts and one test
- **B49** WRAP, `canvas/renderers.ts:119-123`, 4 lines, low. `enrichEmbedCard(item)` only calls the injected `enrich(item)`. The injection is deliberate, the second name is not.
  - *HOLDS, 4 lines.* two callers
- **B50** DUP, `canvas/renderers.ts:132-194,1931-1956`, 22 lines, low. providerMark, providerLogoMark, fontSpecimenMark, binArt and linkGlyph each build an `<svg>` with createElementNS and a run of setAttribute; one 6-line `svg(tag, attrs)` helper replaces them.
  - *HOLDS, 18 lines.* read three of the five
- **B51** DUP (old), `canvas/renderers.ts:396-401`, 4 lines, low. swatchHex normalises a hex again.
  - *PARTLY, 2 lines.* same folding, but this one answers the default colour for a bad value
- **B52** COMMENT, `canvas/renderers.ts`, 480 lines, low. About half the file. Examples: classify()'s doc comment sits on ARCHIVE_EXTS (269-274); 1239-1258 and 1285-1288 tell what used to be missing or wrong in the text renderer; 1453-1484 describes a printed tile that no longer exists; 1828-1838 is ten lines over a one-line function; 1969 an orphaned doc comment stacked on titleOf's.
  - *HOLDS, 470 lines.* 1,026 comment lines, 494 past the fourth; the text renderer's story and the printed tile are pure history
- **B53** DUP, `canvas/renderers.ts:1916-1918,2005-2007,1658-1660,1708-1710,1264-1266 and others`, 12 lines, low. "createElement('div'), className, textContent" written about 25 times in the file; a 4-line `el(tag, cls, text)` helper.
  - *PARTLY, 6 lines.* a helper turns three lines into one only where class and text are both set; most places set more
- **B54** DEAD, `canvas/viewport.ts:748-752`, 6 lines, low. `atMobileTop()`: no caller in the app.
  - *HOLDS, 6 lines.* only the test calls it
- **B55** WRAP (old), `canvas/viewport.ts:525`, 1 lines, low. Re-export of util.ts `reducedMotion`.
  - *HOLDS, 1 lines.* a re-export
- **B56** WRAP, `canvas/viewport.ts:491-504`, 5 lines, low. `farZoom()`, `stillZoom()` and `lodZoom()` are the same number under three names, "one number and should move together" by its own comment.
  - *HOLDS, 4 lines.* two tests name them
- **B57** DUP, `canvas/viewport.ts:1043-1048,1068-1073,1165-1174`, 8 lines, low. "keep the world point under the pointer" arithmetic written three times (zoomAt, pinchTo, zoomAnimAt); one `_zoomAbout(x, y, z)`.
  - *PARTLY, 4 lines.* zoomAt and pinchTo are the same; zoomAnimAt keeps the point fixed over many frames and cannot use the same call
- **B58** COMMENT, `canvas/viewport.ts`, 520 lines, low. About 900 of 1,731 lines are comments. Many are measurements worth one line, or history. Examples: 27-41 (15 lines on a constant that is 1), 320-329, 433-457 ("The detail rung used to ask..."), 505-509 (a paragraph about a function that does not exist), 1654-1661, 1692-1718 (27 lines on one transform).
  - *HOLDS, 500 lines.* 943 comment lines, 523 past the fourth; 16 lines on a constant that is 1, 27 on one transform, a paragraph about a function that is gone
- **B59** DUP, `canvas/web.ts:1107-1112`, 6 lines, low. `liftMs()` parses `--dur-fast` by hand; `fastMs()` from viewport.ts is already imported in this file and does it.
  - *HOLDS, 6 lines.* the only difference is 130 ms instead of 0 when the stylesheet is missing
- **B60** DUP, `canvas/web.ts:876,936,988,1119,1131,1194 and 158,693,998,1021,1057`, 12 lines, low. `pathData(seg.points, r, x, y, curved, curved ? seg.norms : undefined, curved ? seg.caps : undefined)` five times, `curveOn() ? curvePoints(...) : seg.points` five times. Two small functions: `drawn(seg, x, y)` and `traced(seg)`.
  - *PARTLY, 3 lines.* the repeats are real but each is one line already, so little is saved
- **B61** DUP, `canvas/web.ts:262-301`, 12 lines, low. Seven "createElementNS path, set class, set fill none" blocks; one `line(cls)` helper.
  - *HOLDS, 8 lines.* five paths, same three lines
- **B62** DUP, `canvas/web.ts:566-568,642-644`, 4 lines, low. Same "is this line near the view" test twice.
  - *HOLDS, 4 lines.* same test
- **B63** WRAP, `canvas/web.ts:77-78,1243-1250`, 8 lines, low. `fadeInMs = baseMs`, `fadeOutMs = fastMs`, `cornerRadius()` and `curveOn()` each read one field of `look()`; paint calls look() up to ten times a frame. One `const tier = look()` per paint.
  - *HOLDS, 6 lines.* read
- **B64** COMMENT, `canvas/web.ts`, 110 lines, low. Examples: 765-776, 834-838, 842-856, 907-924.
  - *UNSURE, 93 lines.* not opened; B's figure times 0.85, the ratio of the five I opened
- **B65** DUP, `canvas/transport.ts:165-172`, 5 lines, low. "Already playing" block repeats the play handler line for line; name the handler and call it.
  - *HOLDS, 5 lines.* same five statements
- **B66** DUP, `canvas/video.ts:78-84`, 5 lines, low. Its own play-refused message; media/transport.ts `reportPlayError` is the same job and used by the audio strip.
  - *HOLDS, 4 lines.* now at video.ts:59-66; the wording changes from "video" to "file"
- **B67** COMMENT, `canvas/video.ts, stills.ts, surface.ts, spotless.ts`, 75 lines, low. video.ts 5-6, 37-46, 88-98 ("both moved to the bar"); spotless.ts 13-42; surface.ts 84-95.
  - *UNSURE, 63 lines.* not opened; B's figure times 0.85, the ratio of the five I opened
- **B68** BUG, `commands/file.ts:293,305`, 0 lines, low. "Board weight" logs `saving: describeSaving`, the function itself, not a saving. The console shows `f describeSaving(report)`. It needs a report the plan does not have, so drop the import and the key.
  - *HOLDS (read), 0 lines.* file.ts:305 logs the function describeSaving, not what it returns
- **B69** DUP (old), `commands/file.ts:97-101,157-160,196-199,236-240,349-353,361-365,437-441,481-485,538-542`, 14 lines, low. `console.error(err); toast('Could not ...: ' + why(err), 'error')` nine times; one `failed(what, err)`.
  - *HOLDS, 8 lines.* nine pairs become nine lines; two also do other work
- **B70** DUP, `commands/connections.ts:149-184`, 14 lines, low. connectSelection and joinEverything are the same function with another pool and label; connect repeats the mobile check too.
  - *HOLDS, 12 lines.* only the pool and the first message differ
- **B71** DUP, `commands/item-meta.ts:203-215,222-228`, 5 lines, low. lockSelection and toggleAnchor repeat the setItemsLocked + toast pair; toggleAnchor can call lockSelection.
  - *PARTLY, 1 lines.* the shared part is two lines
- **B72** DUP, `commands/item-meta.ts save/send (saveItemFile, sendItemFile)`, 4 lines, low. Same abort check and message shape twice, and both spell `err.name === 'AbortError'` although storage.ts has `isAbort`.
  - *HOLDS, 2 lines.* isAbort must be exported
- **B73** OVERBUILT, `commands/fences.ts:19-37 and connections.ts:26-39`, 14 lines, low. `Band`, `Boxed`, `At`, `Joinable` interfaces restate geometry.ts Bounds, board-model Item and Point, and force a cast at fenceUnder.
  - *HOLDS, 14 lines.* the cast goes with them
- **B74** COMMENT, `commands/item-meta.ts`, 260 lines, low. Examples: 34-64 (31 lines on a one-line filter), "Keep the frame" 28-line block, the RAW block that now sits above canSaveItemFile instead of canDemosaic, "It used to be a ticked row on the item menu".
  - *UNSURE, 221 lines.* not opened; B's figure times 0.85, the ratio of the five I opened
- **B75** COMMENT, `commands/file.ts, view.ts, fences.ts, boards.ts, connections.ts`, 45 lines, low. view.ts 102-105, 152-157; file.ts 331-334.
  - *UNSURE, 38 lines.* not opened; B's figure times 0.85, the ratio of the five I opened
- **B76** OVERBUILT, `storage/storage.ts exportBoard and shareBoard history option`, 6 lines, low. No caller asks for a file without history: every exportBoard() leaves it out and the only shareBoard() call passes true. packForShare() still needs its own.
  - *HOLDS, 6 lines.* no caller passes it
- **B77** DUP, `perf/view-perf.ts:66-93,150-186,226-288`, 30 lines, low. Cull average, full-sync share, image MB and the beat shares worked out three times, once each for the line, the overlay and the table; one `reading()` object feeds all three.
  - *PARTLY, 12 lines.* the arithmetic repeats, but the three outputs are different texts and one is numbers
- **B78** LEGACY, `perf/frames.ts:44,51,58 and view-perf.ts:259-262`, 6 lines, low. `janks` / `jankPct`, "kept for continuity with readings taken before the beat existed, and not to be trusted".
  - *HOLDS, 6 lines.* one reader, which says not to trust it
- **B79** DUP (old), `perf/frames.ts:173 and arrange/arrangements.ts:725`, 10 lines, low. mulberry32 twice (was three times).
  - *HOLDS, 10 lines.* same generator, belongs in util.ts
- **B80** DUP (old), `perf/frames.ts:209-224 and storage/zip.ts crc32`, 14 lines, low. CRC-32 table written twice.
  - *HOLDS, 14 lines.* frames.ts is also bundled into the collage worker, so check that worker's size after the change
- **B81** DUP, `perf/bench-board.ts:196-216`, 8 lines, low. `scaled()`/`bytesOf()` redo surface.ts's surface() + surfaceToBlob(), without the no-OffscreenCanvas fallback.
  - *HOLDS, 4 lines.* read
- **B82** BUG, `perf/bench.ts:714-717`, 0 lines, low. A cancelled run writes `memory.before` measured at the moment of cancelling, so before and after are always equal in that file. Fix: keep `memBefore` outside the try.
  - *HOLDS (read), 0 lines.* a cancelled bench reports the page as it is at cancel time as the "before" figures
- **B83** COMMENT, `perf/view-perf.ts, bench.ts, bench-board.ts, frames.ts`, 120 lines, low. view-perf 136-149, 311-321.
  - *UNSURE, 102 lines.* not opened; B's figure times 0.85, the ratio of the five I opened
- **B84** COMMENT, `canvas/viewport.ts perf flags and perf/view-perf.ts gridPos`, 0 lines, low. see B20, which removes the legacy half
  - *UNSURE, 0 lines.* not opened; B's figure times 0.85, the ratio of the five I opened
- **B85** BUG, `import/drop.ts:624-664`, 0 lines, low. A mixed drop of more than 500 files asks "past the 500 taken at once" two or three times. "Take all of them" is remembered under `count:1200`, then line 660 calls importFiles() again for the photographs and for the rest, and each call with over 500 files asks its own `count:900`. Saying no there cuts to 500 after the person said yes to all. Input: a folder of 900 JPEGs and one PNG. Fix: pass a flag (or use one key, `count`) into the two inner calls.
  - *HOLDS (read), 0 lines.* the allow key is the count, and the inner importFiles() calls check again with another count. Not for somebody who answered "all"
- **B86** WRAP, `import/drop.ts:1381-1385`, 5 lines, low. Re-export of NOTE_TINTS "so the flyout and the tests keep working".
  - *HOLDS, 5 lines.* the test needs its import changed
- **B87** DUP, `import/drop.ts:1463-1467`, 3 lines, low. Reads `--tilt-max` with getComputedStyle by hand; util.ts readToken()/cssNumber path is used for the same token in canvas/web.ts:431 and ui/snapshot.ts:423.
  - *HOLDS, 2 lines.* keep the "no document" guard, tests call addSticker
- **B88** DUP, `import/drop.ts:460-463,548-551`, 3 lines, low. The "ask about the pixels before decoding" pair is written twice, with the same sentence.
  - *HOLDS, 2 lines.* same pair
- **B89** DUP, `import/drop.ts:393-417,532-539`, 10 lines, low. pickFiles, pickReplacement and pickCover set the same four input fields and clear each other's ids; one `openPicker(mode, id, accept)` with one `pickedFor` variable.
  - *HOLDS, 10 lines.* pickCover forgets to clear replaceFor today, harmless because the mode decides
- **B90** DUP, `import/drop.ts:1501-1595`, 10 lines, low. addNote, addSticker, addSwatch, addStyleTile, addFontCard: same defaultSize + addItems([one]) + select shape. A 6-line helper.
  - *HOLDS, 6 lines.* each has its own meta and some have their own cue
- **B91** COMMENT, `import/drop.ts`, 470 lines, low. About half of 1,940 lines. Examples: 1101-1114, 1204-1222, 1264-1286, 1426-1462 (37 lines on a sticker's tilt), 1469-1494, 1522-1537 (the doc comment of addLink left on top of embedPage), 1568-1585.
  - *PARTLY, 360 lines.* 795 comment lines, only 319 past the fourth; much of the rest is single lines on why a check comes first
- **B92** OVERBUILT, `import/budget.ts take() and spent()`, 9 lines, low. Written for "check() measures, charge() bills, take() does both". See the check beside it.
  - *HOLDS, 9 lines.* the app uses only check() and charge(); tests/budget.test.js uses take() and spent() in seven lines
- **B93** WRAP, `import/budget.ts:82-85`, 4 lines, low. Re-export of imageDimensions and Dimensions from image-header.ts.
  - *HOLDS, 4 lines.* only the test uses it
- **B94** DUP (old), `import/artwork.ts mp4Art and mp4Tags`, 9 lines, low. The moov/udta/meta/ilst walk twice; one `ilst(file)`.
  - *HOLDS, 7 lines.* same walk
- **B95** DUP (old), `import/artwork.ts flacArt and flacTags`, 9 lines, low. The FLAC block walk twice; one `flacBlock(file, type)`.
  - *HOLDS, 7 lines.* same walk
- **B96** DUP (old), `import/containers.ts:111-121 and import/artwork.ts isID3/isMP4/ADTS test/tag length`, 6 lines, low. Same magic tests and the same `10 + syncsafe + footer` sum in both files. containers.ts already imports artwork.ts.
  - *PARTLY, 3 lines.* the tag length is the same sum, but the MP4 tests differ on purpose (containers.ts takes moov and mdat, artwork.ts only ftyp)
- **B97** DUP, `import/artwork.ts readVorbis le32`, 1 lines, low. bytes.ts exports le32.
  - *HOLDS, 1 lines.* bytes.ts has it
- **B98** DUP (old), `import/canvas-file.ts safeName, import/drop.ts:352-358, commands/item-meta.ts ownFile, storage name rules`, 8 lines, medium. Four rules for "a name a file system takes", each with a different set of refused characters.
  - *PARTLY, 3 lines.* they refuse nearly the same characters but replace with "_", a space or nothing, which changes the names people get
- **B99** DUP, `import/cfbf.ts FAT and mini FAT loading`, 5 lines, low. Same loop twice; `table(sectors)`.
  - *HOLDS, 4 lines.* same loop
- **B100** COMMENT, `import/containers.ts`, 330 lines, low. Some explain the format and earn their place; many tell what a naive reader would do. Examples: 154-166, 185-197, 217-225, 476-489, 799-803, 1022-1036.
  - *UNSURE, 280 lines.* not opened; B's figure times 0.85, the ratio of the five I opened
- **B101** COMMENT, `import/cfbf.ts, carved.ts, fill.ts, archive.ts`, 45 lines, low. cfbf.ts 220-232, 242-262.
  - *UNSURE, 38 lines.* not opened; B's figure times 0.85, the ratio of the five I opened
- **B102** BUG, `import/packages.ts:173`, 0 lines, low. An .xapk or .apkm has its base.apk unpacked whole: readZip() is called there with no `only`, though the same file has WANTS.android for it. A game's base.apk that inflates past 320 MB throws the ceiling, the `catch` swallows it, and the card gets no icon and no question. Smaller ones inflate hundreds of MB to read one 40 KB picture. Fix: `only: WANTS.android`.
  - *HOLDS (ran), 0 lines.* the same base.apk gives an icon alone and none inside an .xapk when an unrelated entry is damaged
- **B103** BUG, `import/packages.ts:261`, 0 lines, low. `decodeURIComponent(href)` throws on an EPUB whose cover file name holds a bare percent sign ("50% cover.jpg"). The throw goes to bakedPreview()'s catch, so the "any raster named cover" fallback under it never runs.
  - *HOLDS (read), 0 lines.* decodeURIComponent on a href with a bad % throws; the catch in bakedPreview() answers null, so the fallback is skipped
- **B104** BUG, `import/pdf.ts:67-76`, 0 lines, low. A failed load of pdf.js is remembered: `libPromise` keeps the rejected promise, so one dropped request means every PDF is a grey card until the page is reloaded. import/archive.ts loadLib() clears its own on failure (`lib.catch(() => { lib = null; })`); this one needs the same line.
  - *HOLDS (read), fix is incomplete, 0 lines.* the rejected promise is kept. But clearing it is not enough: run in Edge, import() of the same address fails again without a new request; only a changed address (?2) works. Firefox does ask again. import/archive.ts:281 has the same false belief in its comment
- **B105** DUP, `import/heif.ts:155-215 and import/tiff.ts:66-109`, 40 lines, low. The same worker client written twice, line for line: `worker`, `nextId`, `waiting`, run() with a timeout, ensureWorker(), stop(). One `workerJobs(url, ms)` helper. mesh/occt.ts, optimize/ and canvas/matte.ts carry more copies, see below.
  - *HOLDS, 40 lines.* line for line the same; tiff also passes `lift`
- **B106** DUP, `import/slide.ts wrap() and import/page-one.ts wrap()`, 18 lines, low. Same line breaker; page-one's takes the measure as an argument, so slide can import it.
  - *HOLDS, 15 lines.* slide.ts splits on any white space, page-one.ts on a plain space only, so a non-breaking space keeps words together there: pass words in, not text
- **B107** DUP, `import/slide.ts:56-65 and import/page-one.ts:78-87`, 7 lines, low. Same "over MAX_CONTAINER, throw; readZip with MAX_INFLATED" opening, and the same r:embed picture lookup (slide 296-302, page-one 247-251).
  - *HOLDS, 5 lines.* the two sentences differ ("deck", "document")
- **B108** DUP, `import/pdf.ts:82-141`, 12 lines, low. openPdf().render() and firstPageRaster() both size a canvas from a viewport and render; firstPageRaster can use the shared half. Also `toBlob` there against canvas/surface.ts surfaceToPicture().
  - *HOLDS, 8 lines.* the two give up differently, only the drawing half is shared
- **B109** DUP, `import/pur-file.ts:54-66 and import/canvas-file.ts:68-81`, 9 lines, low. "still the same board, normalise, plan, merge, select, toast" written twice; storage/storage.ts mergeBoardFile() has the third.
  - *HOLDS, 9 lines.* the merge in storage.ts also hands over inner boards and a Show button
- **B110** DUP, `import/preview.ts:146-162,219-229`, 10 lines, low. The "largest first, check size, check magic, slice, else throw the blocked one" loop twice.
  - *HOLDS, 8 lines.* only the first copy checks the end of the file; the shared one must keep that
- **B111** DUP, `import/document.ts:146-171, import/artwork.ts sniff(), import/preview.ts isJpeg, import/cfbf.ts:284, optimize pictures`, 14 lines, low. Magic numbers of JPEG, PNG, GIF and WebP spelled in four places. document.ts:150-151 even spells the PNG signature beside an import of isDrawablePng, which tests it again. One `imageType(bytes)` in winimage.ts.
  - *PARTLY, 8 lines.* the document.ts list knows ICO, BMP and Apple's own PNG, so it is the one to keep; the one-line JPEG tests are not worth a call
- **B112** DUP, `import/document.ts:283-293 and import/carved.ts:211-218`, 7 lines, low. Base64 to bytes twice.
  - *HOLDS, 5 lines.* also counted inside B155
- **B113** DUP, `import/pe.ts firstLeaf():209-214 and leafAt()`, 4 lines, low. firstLeaf repeats leafAt's body, without its size check.
  - *HOLDS, 4 lines.* firstLeaf would gain leafAt's size check
- **B114** DUP, `import/heif.ts:263-270`, 5 lines, medium. u8/u16/u32/str beside bytes.ts be16/be32/ascii. These answer 0 past the end; check bytes.ts does the same before swapping.
  - *HOLDS, 5 lines.* I compared them: be16, be32 and ascii also answer 0 or '' past the end, so B's worry goes away
- **B115** COMMENT, `import/heif.ts, tiff-worker.js, tiff.ts, pe.ts, preview.ts, pureref.ts, ooxml.ts, winimage.ts, heif-worker.js`, 110 lines, low. Examples: preview.ts "X3F is little-endian throughout" left over no code; tiff-worker.js 3-28; heif.ts 641-655.
  - *UNSURE, 93 lines.* not opened; B's figure times 0.85, the ratio of the five I opened
- **B116** BUG, `mesh/iges.ts:142`, 0 lines, low. The form number is read from directory field 9 of the second card. IGES keeps the form in field 5 of that card (field 15 of the entry); field 9 is the entity subscript. Input: an IGES file with a planar polyline (entity 106, form 11 or 1). Result: `form` is 0, the record is read as x,y,z triples, it is too short for that, and the curve is dropped, so a face trimmed by it is drawn untrimmed or not at all. Only on the fallback path, when the Open CASCADE worker is not available or refused the file
  - *HOLDS (ran), 0 lines.* a tabulated cylinder over a form 11 copious-data curve draws nothing
- **B117** BUG, `mesh/iges.ts:717-730`, 0 lines, low. Colour sign is the wrong way round. In IGES 1 to 8 are numbered colours and a pointer to a colour definition (314) is written negative. The code looks up only a positive number as a pointer and treats a negative one as a numbered colour. Input: a surface with colour field -123 pointing at a 314 entity. Result: no colour, the model is drawn in board ink. Same fallback path as B116
  - *HOLDS (ran), 0 lines.* a negative colour pointer gives a standard colour instead of the 314 it points at
- **B118** BUG, `mesh.ts:256`, 0 lines, low. `text.match(/facet[\s\S]*?endfacet/g)` rescans to the end of the file for every "facet" with no "endfacet" after it, so the cost grows with the square of the file. Input: a .stl holding the word "facet " over and over. Timed in node: 300 KB 4.3 s, 600 KB 16.8 s, 1.2 MB 71 s, on the main thread. fbx.ts:440 fixed the same thing with indexOf
  - *HOLDS (ran), 0 lines.* 50 KB 70 ms, 100 KB 248 ms, 200 KB 992 ms: quadratic
- **B119** BUG, `mesh/collada.ts:195`, 0 lines, low. A `<polylist>` whose vcount holds one 2 (or 1, or 0) stops at that entry: `if (!(n >= 3) ...) break;`. Input: vcount "3 2 3". Result: the third polygon and everything after it is missing. It should step over that entry's corners and go on
  - *HOLDS (ran), 0 lines.* polylist vcount "3 2 3" loses the triangle after the 2
- **B120** BUG, `mesh/occt.ts:113`, 0 lines, low. The worker answers with the real triangle count, and the message is built from the ceiling instead (`tooBig(maxTriangles)`). Input: a STEP file of 5,000,000 triangles. Result: the question says "This model has 2,000,000 triangles, past the 2,000,000". Should be `tooBig(reply.oversize)`
  - *HOLDS (ran), 0 lines.* five million triangles are announced as two million
- **B121** BUG, `mesh/step.ts:848`, 0 lines, low. `stack.push(...v)` on a long list. Input: a STEP shell with about 200,000 faces, which MAX_FACES allows, in an assembly or with a styled solid. Result: "Maximum call stack size exceeded" and the file is refused. Checked in node: spreading 200,000 values throws. A loop fixes it. Fallback path only
  - *HOLDS (ran), 0 lines.* a coloured STEP shell of 150,000 faces: "Maximum call stack size exceeded". Lines 880-881 have the same spread
- **B122** BUG, `mesh/fbx.ts:97`, 0 lines, low. The "too large" question is asked for every array over the ceiling as the record is met, also for the ones never unpacked (UVs, weights), and before an uncompressed array is held against its own bytes. Input: a 200-byte FBX whose array says 7,000,000 numbers. Result: the person is asked whether to open a big model, when the file is broken. CLAUDE.md wants that to be a plain error
  - *HOLDS (ran), 0 lines.* an 84-byte FBX claiming seven million numbers asks "larger than", where the project rule wants a plain error
- **B123** DUP, `mesh/shared.ts:99-136`, 25 lines, low. `fixFacet`, `fixFacetArrays` and `fillFacetGaps` are one function three times. Every caller of the first two hands in either an all-zero facet or one normal repeated, which is what `fillFacetGaps` handles. Keep that one, typed for `number[]
  - *HOLDS, 22 lines.* read all six call sites: always zero normals or one normal three times
- **B124** DUP, `mesh/ply.ts:186-262,268-359`, 60 lines, medium. The ASCII and the binary body are the same walk over elements, vertices, faces and the rest, written twice. One walk over a `read(type)` and a `skip(type, n)` does both. Hot path for scans, so time it
  - *HOLDS, 50 lines.* same walk; the text one counts words first and the binary one jumps over whole elements, both must stay
- **B125** DUP, `mesh/amf.ts:245-272, mesh/fbx.ts:311-330, mesh/iges.ts:639-680, mesh/step.ts:695-724`, 45 lines, low. Four copies of a 3x3 matrix with an offset: the type, identity, apply to a point, turn a normal, compose two. Same layout in all four. One set in shared.ts
  - *HOLDS, 35 lines.* fbx turns normals with another matrix because it scales, so that function stays its own
- **B126** DUP, `mesh/iges.ts:196-207, mesh/step.ts:380-393`, 8 lines, low. The same loop placing facets and adding them to the build
  - *HOLDS, 7 lines.* now iges.ts:181-191 and step.ts:286-296
- **B127** IMPOSSIBLE, `mesh/iges.ts:198, mesh/step.ts:384`, 6 lines, low. Triangle ceiling checked before `build.tri()`, which makes the same check and throws the same thing on its first line. The three imports it needs go with it
  - *HOLDS, 5 lines.* MeshBuild.tri() makes the same check first and throws the same question
- **B128** DUP, `mesh/amf.ts:231-240, mesh/collada.ts:210-217, mesh/fbx.ts:387-395`, 10 lines, low. Three copies of "tri() wrote the first corner's colour into all three, patch the other two". Belongs beside `normals()` in MeshBuild
  - *HOLDS, 10 lines.* three copies (collada.ts:190-196)
- **B129** DEAD, `mesh/threemf.ts:38-41,225-226,265-277`, 9 lines, low. Every triangle carries p2 and p3, and MeshData carries `pindex`. Nothing reads them: `pick` is only ever called with 0 and `addMesh` reads the object's own pindex
  - *HOLDS, 8 lines.* p2 and p3 are stored and only pick(0) is called; mesh.pindex has no reader
- **B130** DUP, `mesh/threemf.ts:229-243`, 5 lines, low. `component` and `item` build the same object
  - *HOLDS, 4 lines.* same object
- **B131** OVERBUILT, `mesh/zip.ts:114-119,163-169`, 9 lines, low. MAX_INFLATE is the same 512 MB as MAX_BUFFER_BYTES, and `inflateCap()` takes the smaller of the two, so it always equals `CAPS.buf`
  - *HOLDS, 8 lines.* both are 512 MB and lifting sets both to Infinity
- **B132** DEAD, `mesh/xml.ts:24,96,104`, 2 lines, low. The third argument of `open`, `selfClosing`: no handler takes it. `decodeEntities` is exported for nobody. The comments saying the attribute object is reused between calls are wrong, a new one is made for each tag, so the copy in parseXML is not needed either
  - *HOLDS, 3 lines.* no handler takes the third argument
- **B133** WRAP, `mesh/brep.ts:889-898`, 9 lines, low. `emit()` only unpacks three indices and calls `emitPoints()`, from one place
  - *HOLDS, 9 lines.* one caller
- **B134** DUP, `mesh/brep.ts:560-587,975-1000`, 8 lines, low. bandFacets and gridFacets end in the same grid of quads; also `surface.periodV ? 0 : 0` at 561, and the low/high loop in `extent`, `centre` and bandFacets
  - *HOLDS, 8 lines.* same two pushes
- **B135** OVERBUILT, `mesh/ply.ts:78-85,146-149`, 9 lines, low. A byte-by-byte search for "end_header" with its own matcher, then the same bytes are turned into text anyway. `latin1(first megabyte).indexOf('end_header')`
  - *HOLDS, 8 lines.* equal for every header; decoding a megabyte of a scan once costs little
- **B136** DUP, `mesh/iges.ts:223-251, mesh/step.ts:403-419`, 7 lines, low. Both work out the model's size with their own box and the same last two lines; shared.ts has `newBox` and `grow`
  - *HOLDS, 7 lines.* iges has a finite-number test per axis, which must stay
- **B137** IMPOSSIBLE, `mesh.ts:732,734; mesh/tds.ts:185-186; mesh/step.ts:809`, 4 lines, low. readAccessor's undefined index and default `room` (its one caller has dealt with both), a depth limit in `colour()` that never recurses, and `endsWith(X) || === X`
  - *HOLDS, 4 lines.* colour() is called with a depth and never calls itself
- **B138** COMMENT, `mesh.ts and mesh/ (1,010 comment lines)`, 190 lines, low. Most of these say something about the format and should stay. What can go: step.ts and iges.ts repeating what the entity name says ("A frame from three pointers"), xml.ts:131-139 and 236-250 telling the history of a fix, threemf.ts:28-60, occt.ts:76-104, and rows of dashes. step.ts:940 says nine colours and lists eight
  - *UNSURE, 161 lines.* not opened; B's figure times 0.85, the ratio of the five I opened
- **B139** BUG, `optimize/picture.ts:29,352-368`, 0 lines, medium. Animated PNGs are treated as stills. `isAnimated()` knows GIF and WebP only, and SKIP lists gif, svg and avif. Input: a moving PNG (image/png with an acTL chunk, or an .apng). Result: Optimize rewrites it as a still WebP, and the import and the backfill bake a still 1024px copy the card draws instead (canvas/display.ts). One undo brings it back until the originals are discarded. canvas/renderers.ts:1964 does treat .apng as moving. Also: a GIF whose first frame is longer than 4 KB is read as still, so makeThumb() makes a thumbnail it says it does not make
  - *HOLDS (ran), 0 lines.* an animated PNG called image/png becomes a still WebP, and a GIF whose second frame starts past 4 KB is treated as still
- **B140** IMPOSSIBLE, `optimize/media-worker.js:62-65,73-78,95-99`, 12 lines, low. Three branches for other ffmpeg core versions (`self.Module`, a non-function factory, `callMain`). The core is fetched from one pinned address and refused unless its SHA-256 matches, so it is always 0.12.6, which has createFFmpegCore and exec
  - *HOLDS, 10 lines.* the core is pinned by SHA-256
- **B141** IMPOSSIBLE, `optimize/media-worker.js:19-37,40-54`, 24 lines, low. Shape checks on messages only media.ts sends, a second `boot` that cannot happen, and 18 lines of comment defending them, which say themselves that this is no boundary against a stranger
  - *PARTLY, 18 lines.* the boot check is held by tests/media.test.js:113 on purpose ("boots only from bytes"), so that one stays
- **B142** TYPES, `optimize/optimize.ts:118-190`, 45 lines, low. Local copies of types that exist: ItemMeta, ItemView, AssetEntry and Swap, "because state.ts is still unchecked". It has been checked for a long time. Item (board-model.ts), Asset (storage/assets.ts) and AssetSwap (state.ts:995) cover them
  - *PARTLY, 22 lines.* Asset and AssetSwap replace two of the four. But the shared Item keeps `meta` as a bag of unknowns, so the local ItemMeta with its typed keys still does work and stays
- **B143** DUP, `optimize/optimize.ts:706-726,640-647`, 9 lines, low. `viaFfmpeg` builds a name and a type by hand; `derivedFile()` in storage/assets.ts does it from the blob, which firstFrame() already types
  - *HOLDS, 8 lines.* same name and type rule
- **B144** DUP, `optimize/optimize.ts:606-668,769-818, optimize/backfill.ts:55-90`, 15 lines, medium. Cutting a poster and a thumbnail and storing them is written in the idle backfill and again in the optimiser, with the same skip, warn and progress lines round it
  - *PARTLY, 5 lines.* the two passes differ: one item at a time with a memory of refusals, against a pool with progress; only the four lines that file the poster are shared
- **B145** DEAD, `optimize/picture.ts:30-38,143; optimize/opus.ts:12-17,135`, 5 lines, low. `from` and `to` on a shrunk picture and `from`, `to`, `seconds` on an Opus result are filled in and never read
  - *HOLDS, 5 lines.* no reader in app or tests
- **B146** COMMENT, `optimize/ (1,151 comment lines of 2,962)`, 640 lines, low. media.ts is half comment (249), optimize.ts more than half (496). Mostly the story of a past bug or an argument with a reader: media.ts:93-150 on the timeout, 170-215 on the head slice said three times, optimize.ts:560-605 and 730-768 with "used to be". The module headers and the sentence that gives each number its reason should stay
  - *UNSURE, 544 lines.* not opened; B's figure times 0.85, the ratio of the five I opened
- **B147** BUG, `storage/storage.ts:423,470,496, storage/viewing-copy.ts:27-31`, 0 lines, low. Sharing or exporting "without the history" removes only the top board's. `serializeBoard()` puts every board inside the board under `data.boards`, each with its own `timeline` and `trash`, and neither `delete data.timeline` nor `viewingCopy()` looks in there. Input: a board holding a board card whose inner board has deleted cards; Share a link, history off, viewing copy on. Result: the person who opens it gets the inner board's history, its deleted cards and all its full-size photographs, though they were promised none of it
  - *HOLDS (ran), scope narrower, 0 lines.* packForShare({history:false, viewing:true}) kept the inner board's binned note, binned photo and full-size photo. Reachable only through "Send the viewing copy": nothing in the app calls exportBoard/shareBoard with history false (B76)
- **B148** BUG, `board-tree.ts:154-166`, 0 lines, low. `docsHashes()` lists only the files the cards name. Input: copy a board card whose inner board has its own wallpaper or font, open another board, paste. Result: the inner board arrives without them, and they are gone from the next saved file, with no message. `boardHashes()` in storage/mbrd.ts walks the fonts, wallpaper and history too, but board-tree.ts may not import it
  - *HOLDS (ran), 0 lines.* with main.ts's own carry, a board card pasted on another board arrives without the font and the wallpaper it needs; its pictures do arrive
- **B149** DUP, `storage/cloud/google.ts:363-386,431-452`, 20 lines, low. (old) `query()` and `owned()` are the same paged listing; only the search text and the field list differ
  - *HOLDS, 18 lines.* same loop, two arguments
- **B150** DUP, `storage/storage.ts, 18 catch blocks`, 26 lines, low. `console.error(err); toast('Could not ...: ' + detailOf(err), 'error'); return false;` each time. One `failed(what, err)` that returns false
  - *HOLDS, 26 lines.* 17 blocks, a few do one more thing first
- **B151** DUP, `storage/storage.ts:590-625,1475-1500,2195-2212`, 16 lines, medium. Putting an unpacked board on screen (load, the "newer version" copy, the file, the id, the picture, the created stamp) is written in openFile, switchBoard and reopenFile, with the order of the steps subtly different
  - *PARTLY, 6 lines.* the order differs for written reasons (nothing awaited between board, file and id; a copy's new id before or after the load). Only a few assignments can be shared safely
- **B152** DUP, `storage/storage.ts:712-729,756-768`, 8 lines, low. Pushing to the cloud and noting the row: pushOnce and startSyncingBoard end in the same seven lines
  - *HOLDS, 6 lines.* same lines
- **B153** DUP, `storage/storage.ts:1605-1612,1758-1764,1990-1999`, 9 lines, low. "File this blob as a new board, in the folder or on the shelf" in duplicate and in open-version; and the new-file half of writeDocument repeats the end of writeBoardFile
  - *HOLDS, 7 lines.* now storage.ts:1558-1563 and 1699-1704
- **B154** DUP, `storage/zip.ts:688-714,770-789`, 20 lines, low. readZipBlob and readZipEntry both read the tail, find the end record, check it, read the directory, and place an entry by its local header
  - *HOLDS, 15 lines.* the tail, the directory check and placing one entry repeat; security checks, so keep the tests for broken archives
- **B155** DUP, `storage/mbrd.ts:484-498, optimize/opus.ts:512-526, mesh.ts:801-804, import/document.ts:288, import/carved.ts:211`, 14 lines, low. Base64 to bytes four times and bytes to base64 twice. `toBase64` and `fromBase64` belong in bytes.ts
  - *PARTLY, 9 lines.* true, but the import/ half is B112 again
- **B156** DUP, `storage/naming.ts:26-37 and storage/mbrd.ts:800-815; storage/mbrd.ts:236-246,985-993; storage/session.ts:89-92`, 12 lines, low. The version read out of `app` twice; an asset entry's name taken apart twice; `listOf` in both files
  - *PARTLY, 5 lines.* the two version patterns accept different texts (one lets "0.41.2" through, one does not) and the two path readers answer different things
- **B157** IMPOSSIBLE, `storage/matte-cache.ts:137-142,163-167`, 9 lines, low. try/catch around `ensureIndex()`, which cannot fail: `load()` catches everything and answers an empty list
  - *PARTLY, 4 lines.* true in saveMatte only. In loadMatte the same try also covers `await idbGet()`, which can fail, so B's "no other await inside either try" is wrong
- **B158** DEAD, `storage/cloud/sync.ts:56-57, and the file field of BoardSync`, 5 lines, low. (old) `isSynced` has no caller. The row's `file` is written and never read: a push takes the id from the listing
  - *HOLDS, 5 lines.* the test at sync.test.js:509 reads `file` and changes too
- **B159** WRAP, `storage/zip.ts:33,100-113,228`, 7 lines, low. `typeof Blob !== 'undefined'` and `date instanceof Date` checks that are always true, and deflateRaw beside deflateRawBlob, where wrapping the bytes in a Blob makes one do
  - *HOLDS, 6 lines.* read
- **B160** OVERBUILT, `storage/storage.ts:281-368`, 70 lines, medium. A full weighing of every store and every cache, walking each stored value, for one line in the Debug fold (commands/file.ts:278). `navigator.storage.estimate()` alone gives the total. The maintainer's call: it was built to answer one question once
  - *PARTLY, 70 lines.* works and is used by one row in the Debug fold; removing it takes a feature away, so it is the owner's choice and not dead code
- **B161** DUP, `storage/session.ts:640-650,540-552; storage/storage.ts:1690-1692`, 5 lines, low. Reading a stored picture back in two places; `assetBytes()` in assets.ts already adds up the sizes snapshotBoard adds up by hand
  - *HOLDS, 3 lines.* assetBytes() gives the same sum
- **B162** COMMENT, `storage/ and storage/cloud/ (2,667 comment lines of 7,725)`, 1050 lines, low. storage.ts alone has 875 of 2,363. What can go: retold history ("There used to be two", 1034-1046; 1240-1275; 1375-1392), the same rule argued at the function and again inside it (openCloudBoard, mergeBoardFile), idb.ts:112-150 on types, zip.ts:470-520, session.ts:225-242. An empty pair of rules at session.ts:714. Keep every line that says why an order or an await matters
  - *PARTLY, 800 lines.* storage.ts: 875 comment lines, 319 past the fourth, and many say why an order matters for not losing a board. I would cut about 300 there, not 40%
- **B163** DUP, `commands.ts:545-575`, 10 lines, low. selectLike and selectLikeThese write out what `selectWhere()` (267) does
  - *HOLDS, 8 lines.* selectLike names the kind in its message, so selectWhere() needs a word for it
- **B164** DUP, `commands.ts:672-680, main.ts:240,449-457`, 6 lines, low. "Find these cards by id and fly to them" five times (zoomToSelection, zoomToItems, and three times in main.ts). main.ts can call cmds.zoomToItems
  - *HOLDS, 5 lines.* main.ts 'reveal' also selects and skips the phone layout, that one stays
- **B165** WRAP, `commands.ts:81-84`, 4 lines, low. `sharedFence` and `linkTyped` re-exported only so tests can take them from commands.ts
  - *HOLDS, 4 lines.* only two tests
- **B166** DUP, `board-tree.ts:106-117,160-172,187-195, trash.ts:446-451, storage/mbrd.ts:136-146`, 14 lines, low. The walk over a document's cards and its bin's cards, with the same checks, five times. One `docItems(doc)` in board-tree.ts
  - *HOLDS, 12 lines.* same walk
- **B167** DUP, `board-model.ts:582-597`, 6 lines, low. itemMatte, itemBare and itemFaded are one function with the key changed
  - *HOLDS, 6 lines.* same function
- **B168** WRAP, `board-model.ts:426`, 1 lines, low. normalizeAudioOrder is another name for normalizeIdList
  - *HOLDS, 1 lines.* a rename in two files
- **B169** DUP, `board-schema.ts:464-473, ui/fonts.ts:29-31`, 4 lines, low. MAX_FONTS and MAX_FONT_AXES written twice with comments saying they must match. ui/ may import board-schema.ts. One comment names state.ts, where the number no longer is
  - *HOLDS, 4 lines.* allowed by the layer rule
- **B170** COMMENT, `board-model.ts, board-schema.ts, board-store.ts, board-tree.ts, clipboard.ts, commands.ts (801 comment lines of 2,863)`, 300 lines, low. board-schema.ts:351 and 358-366 are doc comments that sit over the wrong thing (a mobile-header line over normalizeMediaFit, the palette text over a constant). Much of commands.ts and board-store.ts repeats a rule already in the module header
  - *UNSURE, 255 lines.* not opened; B's figure times 0.85, the ratio of the five I opened
- **B171** DUP, `geometry.ts:70-77`, 1 lines, low. `side()` inside latticePicture is latticeSide() again
  - *HOLDS, 1 lines.* same arithmetic
- **B172** DEAD, `geometry.ts:347-356, web-route.ts:211-212, style-tile.ts:68-72, quality.ts:98-99, consent.ts:215-216, fences.ts:176-179`, 26 lines, low. `topEdge`, `anchorFor`, `styleTileContents`, `qualityOverridden`, `askingStopped`, `fenceMembers`: called by tests only. Their tests go or change with them
  - *HOLDS, 26 lines.* six names, tests only; same as my C9 for topEdge, so count once
- **B173** DUP, `history.ts:75-91,171-173,263-288`, 9 lines, low. The two "pass it through" halves of commit() are the same but for one emit; dropStacks and clearHistory empty the same three things; clearRedo is one line called once
  - *HOLDS, 7 lines.* dropStacks also announces, so clearHistory would announce twice
- **B174** DUP, `layout.ts:237-246`, 4 lines, low. rawObstacles and rawBlockers are made by the same map
  - *HOLDS, 4 lines.* same map
- **B175** DUP, `layout.ts:317,386,524,664`, 6 lines, low. A profile's step, columns and spacing with their fallbacks worked out four times; the fallback is 64 in one place and DEFAULT_SETTINGS.gridStep in the others
  - *HOLDS, 5 lines.* read
- **B176** IMPOSSIBLE, `layout.ts:714-721`, 5 lines, low. "This is the backstop, not the path": every card has a record by then, as the Mobile half says of itself. `board.items.map(it => map.get(it.id)!)` as there
  - *HOLDS, 4 lines.* a hole would then crash the layout switch instead of using the live place; little to win
- **B177** COMMENT, `layout.ts (569 comment lines of 1,388)`, 370 lines, low. Nearly every function carries a page. Doc comment of snapAll() (about 1115-1142) sits over the latticeShape type; "see the note in completeLayout()" is inside completeLayout(); 536-600, 640-690, 855-1000 argue at length what the header or one line can say
  - *UNSURE, 314 lines.* not opened; B's figure times 0.85, the ratio of the five I opened
- **B178** COMMENT, `connections, consent, controls, crypto, errors, fences, geometry, history, image-header, layout-settings, color (481 comment lines of 2,176)`, 90 lines, low. Mostly in good order; history.ts and fences.ts have the most to give
  - *UNSURE, 76 lines.* not opened; B's figure times 0.85, the ratio of the five I opened
- **B179** BUG, `trash.ts:436-457`, 0 lines, low. **Emptying the drawer can destroy a board's own font or wallpaper.** `kept` is built from cards only. `boardHashes()` in storage/mbrd.ts also keeps `settings.fonts` and `wallpaper`; this does not, for this board or the other levels. Input: add a font (the app puts a specimen card of it on the board, with the same file), delete the specimen card, empty the drawer. Result: the font's bytes are purged, the text stays in that face until the board is closed, and the next save has no font. Checked in node: with a font and a wallpaper picture also on cards, `emptyTrash()` hands both files to the purge. No undo brings bytes back. Fix: add the font and wallpaper hashes of the board and of every other level to `kept`
  - *HOLDS (ran), 0 lines.* a board with a font and a custom wallpaper, their cards deleted, drawer emptied: both files purged, and the saved and reopened board lists the font with no bytes
- **B180** DEAD, `web-route.ts:3,38-39,244-267 (part),308-310,346-364,526-545,647`, 48 lines, low. The 'taut' shape. canvas/web.ts look() asks for grid, curve or square only, since 2026-09-12. `aim()`, PULL_CLEARANCE, the straight-line try and the taut half of `done()` run for nobody. The "easy" two-bend path at 536-545 goes too: for square and grid the same pair was just tried and refused by the face-pair loop above it, and curve has returned. Four tests go with it. `pull()` and `exitTowards()` stay
  - *HOLDS (ran), 48 lines.* nothing asks for 'taut', and in 60,000 random boards with the three real shapes the "easy" path was taken 0 times
- **B181** DUP, `web-route.ts:1088-1100,1115-1123`, 7 lines, low. The two-point curve is written twice in curveLegs(). `const route = { blocked }` at 460 is also not needed
  - *HOLDS, 6 lines.* same leg twice
- **B182** DUP, `web-graph.ts:86-172,178-283`, 26 lines, medium. EdgeGrid and CardGrid each carry the same grid: size, `_col`, `_row`, registering in cells, the wide list and the stamped walk
  - *HOLDS, 26 lines.* same grid; hot code
- **B183** DEAD, `web-graph.ts:75`, 1 lines, low. `taken.add()` after the last read that could matter: `seen` already made each candidate unique. The header also says canvas/web.ts draws these; commands/connections.ts is the only caller
  - *HOLDS, 1 lines.* `taken` is not read after the candidates are made
- **B184** DUP, `sticky.ts:70-79,91-107`, 8 lines, low. measureStick() is wouldStick() with one more test, the z order
  - *PARTLY, 6 lines.* same test, but wouldStick takes a box and measureStick a card with its height; the pool differs too
- **B185** DUP, `sticky.ts:305-323, fences.ts:294-311, trash.ts:73-87,165-181`, 26 lines, medium. "Add whatever is on what is already moving, until nothing more joins" four times. One `followersOf(ids, pool, parentOf)`; the order of the answer matters to trash.ts
  - *PARTLY, 16 lines.* sticky.ts and fences.ts are the same; trash.ts walks forwards on purpose, "dependency order", and the bin one goes by a stamp and returns entries
- **B186** DUP, `fences.ts:84-105,110-124; fences.ts:164-174, sticky.ts:216-228`, 11 lines, low. Smallest fence round a point is written in measure() and fenceAt(); the list of furniture ids is built the same way in both seed functions
  - *HOLDS, 10 lines.* fenceAt with a `keep` does it
- **B187** DUP, `timeline.ts:273-285,392-402,404-411,656-664,752-767`, 14 lines, medium. mergeChanged/mergeDeep and mergeText/mergeTopText are one pair with a depth; the "which keys differ" loop is written three times
  - *PARTLY, 8 lines.* the deep one falls back to the new value and the flat one does not, and the third loop returns names
- **B188** DUP, `timeline.ts:289,412,731`, 2 lines, low. KEYED_SECTIONS written out again as `sections` in mergeDelta() and runKey()
  - *HOLDS, 2 lines.* same list
- **B189** SWALLOW, `quality.ts:114-118`, 1 lines, low. A listener that throws is dropped without a word. The app's event bus reports such errors (reportCaught in util.ts); here a failed quality change leaves half the board on the old level and nothing in the console
  - *HOLDS, 0 lines.* one line changes, none goes
- **B190** IMPOSSIBLE, `page.ts:73-80, main.ts:801, measure.ts:283-292`, 13 lines, low. `new URLSearchParams(text).get()` does not throw on a bad query; `navigator` always exists in main.ts; decades() guards against a non-finite width its own comment says cannot arrive
  - *PARTLY, 5 lines.* the first two hold. The guard in measure.ts stops an endless loop and says why, so it stays
- **B191** DUP, `util.ts:339-385`, 12 lines, low. capturePointerSafely and releasePointerSafely are the same catch, over hand-written types that allow an element without pointer capture
  - *PARTLY, 6 lines.* the catch can be shared; the loose types are what the tests' fakes need
- **B192** DUP, `ui/snapshot.ts:258-262, style-tile.ts:29-34`, 5 lines, low. `hashAt` and `pixelHash` written twice
  - *HOLDS, 5 lines.* same two functions
- **B193** COMMENT, `main.ts, measure.ts, merge.ts, notify.ts, onboarding.ts, page.ts, prefs.ts, quality.ts, stacking.ts, sticky.ts, style-tile.ts (960 comment lines of 2,816)`, 430 lines, low. measure.ts is 60% comment: 40 lines tell the three past values of one constant (31-67). onboarding.ts:226-250. main.ts:310-330 and the "After X, before Y" lines that tests/boot-order.test.js already holds. quality.ts says six flags in one comment and eight in another
  - *UNSURE, 365 lines.* not opened; B's figure times 0.85, the ratio of the five I opened
- **B194** COMMENT, `timeline.ts, tour-model.ts, trash.ts, util.ts, web-route.ts (1,125 comment lines of 3,975)`, 430 lines, low. tour-model.ts is 64% comment. timeline.ts:600-603 is two comments cut into each other mid-sentence. web-route.ts:387-420 and 465-500 say the same thing twice
  - *UNSURE, 365 lines.* not opened; B's figure times 0.85, the ratio of the five I opened
- **B195** WRAP, `state.ts:27-95,150-290`, 60 lines, low. Seven base modules are imported by name and then exported by name, two full lists each. `export { a, b } from './x.ts'` for the names state.ts does not use itself keeps one list, as stacking.ts already does at 262. `rebuildFrom`, `MOBILE_COLUMN_OPTIONS` and `replayTo` are passed on for nobody in the app
  - *HOLDS, 55 lines.* the layer test only looks at which file imports which; the names state.ts uses itself still need an import
- **B196** DUP, `state.ts:600-625,1282-1300,1591-1625,1648-1672, layout.ts:1068-1079`, 16 lines, low. "Set this key in meta, or take it out" written by hand six times beside patchMeta(), which does it too. One `withMeta(meta, key, value)`
  - *HOLDS, 12 lines.* the shape is there in setSwatchHex, setItemsTagged and unstickItems, but each does more in the same write
- **B197** DUP, `state.ts:1190-1275`, 14 lines, low. Bare, faded, ASCII and rolled each pass the same two arrows to patchMeta(); setFenceTint and setNoteTint share one validator word for word
  - *HOLDS, 12 lines.* same two arrows
- **B198** DUP, `state.ts:1405-1408,1424-1428,1454-1457`, 7 lines, low. sameRect, sameAdjust and sameFlip: one `sameKeys(keys)`
  - *HOLDS, 6 lines.* three field lists
- **B199** DUP, `state.ts:1788-1845`, 12 lines, low. mobileHeader, mediaFit, paletteSources and wallpaper in setSetting(): normalise, compare, store, mark dirty, announce, four times
  - *HOLDS, 9 lines.* wallpaper also plays a sound, so it keeps a line of its own
- **B200** DUP, `state.ts:1894-1903,2128-2137,1846-1858; layout.ts captureLayoutSettings`, 6 lines, low. Splitting a look and copying it through cloneSettings()
  - *HOLDS, 5 lines.* setAppearance and wearLook share their first three lines
- **B201** DUP, `state.ts:364-392,1340-1392,2254-2308,2334-2370; trash.ts:125-131`, 18 lines, medium. Putting cards back at their places on undo, the new child board with its card, and the swap of one card for another (swapItem in trash.ts, `swap` in retypeItem)
  - *PARTLY, 8 lines.* only "put the cards back at their old places" and making the child board repeat; each command announces other things in its own order
- **B202** COMMENT, `state.ts:566-580`, 14 lines, low. `noteName` is another name for noteNameOf. The block under it says there is no `setItemText()` and must not be one; there is one, 125 lines below, doing something else. The rule it means is about notes and belongs on setNoteContent()
  - *UNSURE, 11 lines.* not opened; B's figure times 0.85, the ratio of the five I opened
- **B203** COMMENT, `state.ts (850 comment lines of 2,480)`, 420 lines, low. Examples: setItemUpAxis (30 lines over 25 of code), resettle (30 over 14), commit history of loadBoard (18), loadLevel (every line). swapAssets' text sits over the AssetSwap type
  - *UNSURE, 357 lines.* not opened; B's figure times 0.85, the ratio of the five I opened
- **B204** DUP, `104 places in 37 files, about 50 of them in this slice`, 25 lines, low. `n === 1 ? '' : 's'` by hand. One `plural()` exists, private to ui/editor/view.ts:1204, and `itemCount()` in clipboard.ts covers "n items"
  - *PARTLY, 0 lines.* I count 54 places in 22 files in the source, not 104 in 37 (B probably counted the built bundles). Each is part of one line, so a helper saves no lines

### C: tests

- **tests/appearance** TRIM, 34 lines. 215-225 (a test of this file's own regexes), 287-291 (checks a removed slider is still gone), 371-388 (pins two source lines of the menu). safeVars and token-parity tests stay and are the good part
  - *PARTLY, 27 lines.* 212-225 and 287-291 go. From 371-388 keep "the menu sets no .palette =", the only guard against saving "Dynamic" as a palette name.
- **tests/artwork** TRIM, 6 lines. 207-212: same fixture and weaker assert than 193-200. GOOD 232d8ac9, 9ac125e1 for the rest
  - *HOLDS, 6 lines.* Same fixture, weaker check.
- **tests/bench** TRIM, 4 lines. 221-224 (counts three items, restates fingerprint())
  - *WRONG, 0 lines.* The only test that calls fingerprint(), with real input and output. Four lines.
- **tests/boot** TRIM, 4 net lines. 91-102: regexes over idb.ts. tests/idb.test.js has a fake IndexedDB that can do this for real (throw InvalidStateError once, expect the write to land). replace, do not just delete: nothing else covers the reconnect
  - *PARTLY, 0 lines.* Right that it should be a real test, but fakeIndexedDB cannot throw InvalidStateError or fire onclose yet, so the fake must grow first. Nothing else covers the reconnect; net saving is nil.
- **tests/budget** TRIM, 14 lines. 73-75 (repeated by 167-172), 144-152 (same path as 77-80 with another header)
  - *HOLDS, 14 lines.* Both cases are repeated.
- **tests/cfbf** TRIM, 4 lines. 406-409: `bad` and `at` are built, asserted on and never used. GOOD 1fc2caf3 (the DIFAT loop, 27 GB)
  - *HOLDS, 4 lines.* Unused values.
- **tests/clean** TRIM, 330 lines. see C2, C3. the biggest test file covers a hidden game
  - *PARTLY, 180 lines.* The row says 330, but C2 and C3 name 240 and the ranges listed add up to 225. The other 105 lines are named nowhere.
- **tests/close-plate** DELETE, 85 lines. all. pins the px of one X icon as text (viewBox, padding:0, border:0). If it breaks the X is half a pixel off; the browser suite or a look catches that, and no data is at risk
  - *WRONG (keep), 0 lines.* It came with 01710ab9, a fix for an X that Firefox and Chromium drew 0.5 to 0.8 px off its plate. C's fallback does not exist: no browser spec looks at this button, and half a pixel is not noticed in a look. The third test's exact CSS could be thinned, no more.
- **tests/columns** TRIM, 15 lines. 90-96 (calls a pure function twice: cannot fail), 140-146 (repeats 31-35 with one more box)
  - *HOLDS, 15 lines.* One cannot fail, one is a repeat.
- **tests/connections** TRIM, 9 lines. 167-174: "a hint card can never carry one into a file" builds a board with NO connection and asserts there are none. Cannot fail. Either add the pair or drop it. GOOD a0538599 for the rest
  - *HOLDS, 9 lines.* Cannot fail as written. Adding the missing pair is better than deleting it.
- **tests/consent** TRIM, 22 lines. 221-236 (its own comment says a missing entry is a type error), 245-249 (n MB is n MB). withLift and isOversize tests stay
  - *HOLDS, 22 lines.* The type already demands the table.
- **tests/csp** TRIM, 20 lines. 198-213 (190-196 already refuses anything but self and hashes in script-src; default-src is what is left, fold in one line), 407-414 (376-385 already checks the exact list). rest named in CLAUDE.md
  - *PARTLY, 8 lines.* Only the eval test (208-213) is covered. 198-206 also reads script-src-elem, script-src-attr and default-src, which 190-196 does not. 407-414 guards every header, 376-385 only the policy. Security: keep both.
- **tests/css-tokens** TRIM, 17 lines. 60-65 (declares restated), 67-75 (asserts a COMMENT in ghosts.css still has a phrase in it). the ratchets stay. 158-170 pins a token no rule reads (--font-serif-display); see C4
  - *PARTLY, 10 lines.* 67-75 asserts a comment and goes. 60-65 stays: no other test notices a --t-* size that is used but no longer declared.
- **tests/cuelume** TRIM, 7 lines. 43-48 ("voiceFor() has grown an argument": checks a removed feature is still gone). engine tests are behaviour and stay
  - *HOLDS, 7 lines.* Removed feature still gone.
- **tests/desktop-menu** TRIM, 20 lines. 8-11, 23, 48-60: `skip` until desktop/ exists (it is committed since long ago, so the skip can never fire) and a second test that saveAs is on the menu
  - *HOLDS, 20 lines.* The skip can never fire now.
- **tests/desktop-store-format** TRIM, 7 lines. 80-85: `!('__bytes' in (out.view ?? {}))` is true whatever encode() does to a Uint8Array. rest GOOD
  - *HOLDS, 7 lines.* Always true.
- **C1** DUP, `tests/board-compact.test.js:27-70, tests/board-folder.test.js:31-81, tests/board-swap.test.js:26-70, tests/bench-guard.test.js:31-66`, 85 lines, low. the same fake desktop shell (Map disk, folder.list/create/rename, native, lifecycle, updates) written four times, and more copies in later files listed below; one `fakeDesktop(disk, over)` in helpers.js
  - *HOLDS, 85 lines.* Four near-equal shells, a fifth in platform.test.js. The shared one must keep the differences (free names, write counter, append check).
- **C2** TESTS, `tests/clean.test.js:106-119, 183-208, 255-290, 1700-1709, 1764-1805`, 145 lines, low. regexes over clean.ts and clean.css that pin exact spelling (`const CHECK_MS = 4000;`, `min-height: var(--chrome-button-h)`, `.length ? (free|unmopped) :`). They go red on a rename and stay green when the game is broken. What still catches a break: playing it. Keep 93-104, 121-136, 147-181, 210-242 (bugs that shipped: a stuck finger, a session that leaked into the next, commits c322a656, a87841f0) and 292-306 (no :has() on the root, 1f4746b8, a real 45 ms cost)
  - *PARTLY, 108 lines.* Listed ranges are 128 lines, not 145. Keep 106-119: without it the leak test at 93-104 passes on an empty block, or on state moved out of it. Keep the "not pinned left and right" check in 255-290.
- **C3** TESTS, `tests/clean.test.js:480-490 (restate two table rows), 919-922 (same case as 913-917), 1302-1315 and 1394-1406 (the web holding its three cards, already in 1152-1160 and 1352-1366), 1457-1473 (rewrites the interpolation of jetShape() in the test), 1531-1542 (tuning numbers, half repeated by 1513-1529), 1854-1861 (repeats 393-441 for two kinds), 1877-1885 and 1887-1895 (deal details)`, 95 lines, low. repeats inside one file
  - *PARTLY, 72 lines.* Keep 1310-1315 (tally() with webs is called nowhere else), 1877-1885 (tape and notes are really dealt) and 1887-1895 (one kind per patch): behaviour of planBoard() with no other test.
- **C4** LEGACY, `web/assets/css/tokens.css:384-398 + tests/css-tokens.test.js:150-170`, 30 lines, medium. --font-serif-display is read by no rule and no module; only the look allowlist and this test keep it. Boards could hold `--font-display: var(--font-serif-display)` as a value, so check saved boards first
  - *HOLDS, 30 lines.* No rule reads the token and no version of the menu wrote a var() of it, so old boards look the same. But the test is a written decision to keep it: ask first. Keep the "Playfair ships" test at 170-176.
- **tests/document** TRIM, 4 lines. 230-232 (one line, already the list at 40-51). foreign-file reader
  - *PARTLY, 3 lines.* C says .pdn is in the list at 40-51. It is not. Add 'a.pdn' there first, then delete; as written the only check goes.
- **tests/documents** TRIM, 5 lines. 98-102 (checks that JavaScript sorts strings). GOOD 143a6a38, 1fc2caf3; scrub() is security, keep all
  - *HOLDS, 5 lines.* Tests JavaScript's own sort.
- **tests/embed** TRIM, 11 lines. 205-215 (greps embed.ts for `fetch(`; the no-cookie origin is asserted at 148 and the CSP tests hold what may be fetched). the rest guards an iframe src, keep
  - *WRONG, 0 lines.* It holds that nothing contacts YouTube or Spotify before a press (opt-in since a99821f9). The CSP does not hold that: the policy allows the oembed hosts, because embed-meta.ts uses them after the press.
- **tests/errors** TRIM, 9 lines. 230-237 (repeats 201-207: hands the module a sentence and reads it back)
  - *HOLDS, 9 lines.* Repeat.
- **tests/farlands** TRIM, 25 lines. 18-24 (constant restated), 62-66 (Math.hypot), 80-87 ("true by construction", its own words). 119 lines for a joke card; if it breaks the card shows early or not at all
  - *HOLDS, 25 lines.* Constants and arithmetic of a joke card.
- **tests/fence-prompt** TRIM, 7 lines. 56-61 (a constant is between 2 and 3 cm)
  - *HOLDS, 7 lines.* Constant in a range.
- **tests/fences** TRIM, 11 lines. 279-288 (same story as 710-721, which also checks the paint order). good behaviour tests
  - *PARTLY, 10 lines.* Move one line, `f.z > other.z`, into 710-721: that test never checks that the fence itself came forward.
- **tests/ffmpeg-accel** TRIM, 4 lines. 70-72 (list restated)
  - *HOLDS, 4 lines.* List restated. The order does choose which encoder is tried first, but the test only copies it.
- **tests/flyout** TRIM, 23 lines. 82 and 203-223 (greps menu.ts for names; checks `.is-flyout` has not come back). if a row kind goes, noteEntries/arrangeEntries rows draw blank: tests-browser/menus.spec.js opens them
  - *PARTLY, 14 lines.* The .is-flyout check goes. The swatch and range check stays: menus.spec.js only asks that the flyout is visible, so blank rows would pass.
- **tests/geometry** TRIM, 13 lines. 80-83 (65-71 with one item), 134-136 and 138-140 (covered by 157-168). pure arithmetic, good cases for turned cards
  - *PARTLY, 9 lines.* 138-140 is the only absolute "outside" case for a straight card; 157-168 only compares turned with straight.
- **tests/get-app** TRIM, 8 lines. 38-44 (checks a removed page is still gone). 17-36 keep: a dead download link shows only on the deploy
  - *HOLDS, 8 lines.* Removed page still gone.
- **tests/ghosts** TRIM, 12 lines. 171-175 (repeats 61-63), 244-249 (maps an array to itself)
  - *PARTLY, 9 lines.* Keep `stopName(7)`: the only test of the fallback for a bad level.
- **tests/grain** TRIM, 45 lines. 91-97, 100-142 (exact CSS values of a texture: 256px, 717px, 0.8; the test says itself that it failed on a tuning change). keep 64-85, the CSS copy of the fade band really can drift. A broken cork look is seen at once
  - *PARTLY, 18 lines.* Pixel sizes can go. Keep: Harsh gets no texture on a fence (--grain in the opacity), cork only at Softish, and the fade still reachable.
- **tests/hash** TRIM, 7 lines. 97-102 (every other test already compares to Node's hex)
  - *HOLDS, 7 lines.* Every other test compares with Node's own hash.
- **tests/heif** TRIM, 7 lines. 212-217 (same as 236-245). GOOD 1fc2caf3 (1.16 GB out of 19 KB)
  - *PARTLY, 5 lines.* The surviving test does not check cellW and cellH; move those two asserts.
- **tests/input** TRIM, 25 lines. 103-105, 304-313 + 765-774 (315-336 has the same split for capture; fold the three into one), 204-211, 275-279. best gesture coverage there is; 338-378 read source text because the pipeline is a closure, both for real wedges, keep. GOOD 1fc2caf3
  - *PARTLY, 22 lines.* 103-105 stays: the only marquee dragged up and left. The three capture tests cover two functions, so folding saves less.
- **tests/inventory** TRIM, 8 lines. 310-316 (tests formatBytes of util.ts, not the sheet). wrong sums would promise bytes back
  - *WRONG, 0 lines.* In the wrong file, but the only test of formatBytes() in the suite. Move it, do not delete it.
- **tests/item-shadows** TRIM, 18 lines. 25-28, 45, 54-59 (exact statements of items.ts: any rename turns red, a real misplaced ring stays green). GOOD 78186106, 8cbc438f for the z-index half, keep that
  - *PARTLY, 7 lines.* The exact items.ts statements go. The two `pointer-events: none` checks in 54-59 are CSS and stay: without them a layer over the board can take every press.
- **tests/layers** TRIM, 14 lines. 287-293 and 311-315. GOOD 61fde64d. The DEBT maps are empty, so these two loop over nothing and cannot fail; 278-285 already compares found against recorded both ways and catches a stale line
  - *HOLDS, 14 lines.* deepEqual is already two-way.
- **tests/layout-settings** TRIM, 5 lines. 75-78. GOOD 8cbc438f
  - *WRONG, 0 lines.* C gives no reason. It is the only check that Whimsy leaves snap alone on a phone.
- **tests/layout** TRIM, 52 lines. 98-103 (17 items at 106 cover it), 331-334, 641-650 (list restated), 652-683 (tests its own helper; the comment says nothing below uses it, web.test.js has the real one). GOOD d4e5561f, bdd2a63f
  - *HOLDS, 52 lines.* 652-683 tests its own helper, by its own words.
- **C5** TESTS, `tests/layout.test.js:652-683`, 32 lines, low. the test file checks its own `crosses()` helper and no app code
- **C6** TESTS, `tests/layers.test.js:287-293, 295-301 note, 311-315`, 14 lines, low. cannot fail while the maps are empty, and 278-285 / 303-309 use deepEqual so a stale entry already fails there
- **C7** TESTS, `tests/grain.test.js:86-142`, 45 lines, low. pins look values of a texture in the CSS text
- **tests/markdown** TRIM, GOOD fe58d9b0, 7 lines. 310-316. same case as 214-218, which stays
  - *HOLDS, 7 lines.* Repeat.
- **tests/mbrd** TRIM, GOOD 70aec6c2 40db22e1, 21 lines. 271-275, 767-782. 996-1004 and 665-671 check the same; round trips stay
  - *PARTLY, 16 lines.* 271-275 stays: it packs `boards: {}`, 996-1004 has no `boards` at all. Writing `requires` for an empty map would make older versions refuse the file. 767-782 can go, but the cover is 674-699, not the lines C names.
- **tests/measure** TRIM, 11 lines. 30-36, 38-40. first is history ("no longer life size"), second is inside 42-47
  - *HOLDS, 11 lines.* History, and a repeat.
- **tests/menu-keyboard** TRIM, 46 lines. 130-175. regexes that fix exact statements, two comments and a CSS class name; the focus rules (18-128) stay until tests-browser/menus.spec.js covers them
  - *PARTLY, 26 lines.* C's fallback is false: no browser spec opens the Feed or Playlist. Drop the statement and comment pins, keep that both repaint the selection and show it, because Delete there once could take a group unseen.
- **tests/mesh-formats** TRIM, GOOD 232d8ac9 9ac125e1, 20 lines. 1264-1283. title says "a question, not a refusal", the body only asks for any Error; line 401 feeds the same file and expects corruption
  - *HOLDS, 20 lines.* Title and body disagree; line 401 has the honest version.
- **tests/mesh** TRIM, GOOD 9ac125e1 fe58d9b0, 32 lines. 360-369, 457-461, 594-604, 615-620. first two are in mesh-formats 41-58 and 69-76; third repeats 475-486 (its own comment says the function is never reached); fourth checks that a constant is in a range
  - *HOLDS, 32 lines.* All four repeated or empty.
- **tests/meta-hashes** TRIM, GOOD 1fc2caf3 f09d5105, 3 lines. 31-33. itemHashes() maps over the same list, so both sides are one value; the hand-written list at 24-29 is the real check
  - *HOLDS, 3 lines.* 24-29 and the malformed-key loop cover it.
- **tests/model** TRIM, 37 lines. 311-327, 329-336, 356-367. a removed function is still gone; the test's own parser; one exact CSS line
  - *PARTLY, 30 lines.* Keep `SHOT_MAX = MAX_BUFFER`: a plain number there makes stills softer than the live model and nothing else would say so.
- **C8** DUP, `tests/mesh-limits.test.js + tests/mesh-formats.test.js`, 115 lines, low. the same builders are written in both files: igesFile (27 lines), fbxNode/fbxBytes/fbxLong/fbxArray (45), stepFile (10), a zip builder (45), 3DS chunk/u16/f32 (12). One tests/mesh-builder.js, the way pur-builder.js is shared
  - *HOLDS, 115 lines.* Same builders in both files. The two zip builders differ by one option (sameLocal).
- **C9** DEAD, `web/assets/js/geometry.ts topEdge + tests/geometry.test.js:174-185,267-278`, 35 lines, low. only its own tests call topEdge
  - *HOLDS, 35 lines.* No caller of topEdge outside its tests.
- **C10** DUP, `tests/markdown.test.js:10-66, tests/obsidian-markdown.test.js:12-56`, 35 lines, low. the same FakeNode, show() and render() twice; latex, drawer, hud and documents have smaller ones of their own shape
  - *HOLDS, 35 lines.* Same fake DOM twice.
- **C11** TESTS, `tests/mesh.test.js, mesh-formats, markdown, mbrd, measure, meta-hashes (ranges in the table)`, 94 lines, low. repeats, one false title, one test that compares a list with itself
- **C12** TESTS, `tests/menu-keyboard.test.js:130-175, tests/model.test.js:311-336,356-367`, 83 lines, low. source-text checks of exact statements
- **C13** DUP, `tests/mbrd.test.js:716,748,844,861,878,890,910,969`, 8 lines, low. `const { writeZip } = await import(...)` inside tests, while line 13 already imports it
  - *HOLDS, 8 lines.* Imported at the top already.
- **C14** LEGACY, `tests/mbrd.test.js:1021-1063 and the reader branch it covers`, 42 lines, medium. stored versions as v0.197 wrote them, one release. Drop only together with the reader's tolerance, and only if no such board exists
  - *UNSURE, 0 lines.* There is no reader branch to drop: it is general tolerance plus one name in board-schema.ts. The two tests hold that an old file still opens. Only the maintainer knows if v0.197 files exist; until then keep all 42 lines.
- **tests/optimize-empty** TRIM, GOOD 9a96b0b2, 11 lines. 166-176. 127-147 runs the same case; move its return-value check there
  - *HOLDS, 10 lines.* Move the return-value check first, as C says.
- **tests/paper** TRIM, 4 lines. 37-40. follows from 30-35
  - *HOLDS, 4 lines.* Follows from the test above.
- **tests/pigments** TRIM, GOOD 1fc2caf3, 16 lines. 471-480, 803-806, hueOf at 675. repeats of 727-735 and 710-721; a second hueOf. The legibility loops are the good part. 243 comment lines, see the COMMENT section
  - *PARTLY, 6 lines.* 471-480 stays: it is the only test of a picked colour at Softish and Harsh. 727-735 runs the default level only.
- **tests/platform** TRIM, 14 lines. 272-285. builds a reference it never passes on, then checks the name it just set
  - *HOLDS, 14 lines.* Its title promises Save writes back; its body never checks that. That promise stays untested either way.
- **tests/playback** TRIM, 60 lines. see the note under C15. 9 of 11 are regexes over source; an old wrong guard "is not back" and a renamed variable "is not back" are the clearest
  - *PARTLY, 30 lines.* 95-105 (in C23, though C15 says keep) is WRONG: teardown.test.js sees releaseStills() called, not that it frees anything. Keep the rebind check, the --wash clash and the saved selection, all fixes from 520e54bd or later. 117-127 goes.
- **tests/quality** TRIM, 65 lines. 37-46, 78-102, 206-242. a retired flag is still gone; exact statements from source. The level table and the strobe-safety check (258-268) stay
  - *PARTLY, 38 lines.* Keep the is-held test (at Light every photo was drawn from its thumbnail), "Light hides the grain" and "connections ignore the dial".
- **tests/renderers** TRIM, GOOD 61fde64d, 42 lines. 146-164, 186-208. (old) note-model.test.js:104-108,143-157,195-199,270-276 checks the same
  - *PARTLY, 30 lines.* note-model.test.js covers most. Not covered there: a note's own unknown font, size and valign from a file, and the empty note.
- **tests/settings-panel** TRIM, 70 lines. 33-37, 159-162, 254-271, 352-360, 396-424. lists of tabs and row ids typed out a second time; retired rows still gone
  - *PARTLY, 61 lines.* 352-360 stays: the run test at 320-350 skips a row with no `reveal`, which is the mistake this one catches.
- **C15** TESTS, `tests/playback.test.js:81-93,117-127,144-177`, 60 lines, low. see above. Keep 17-79 (behaviour and swallowed play errors) and 95-115 (leaks)
- **C16** TESTS, `tests/quality.test.js (ranges above)`, 65 lines, low. exact-statement regexes and a retired flag
- **C17** TESTS, `tests/settings-panel.test.js (ranges above)`, 70 lines, low. restated lists; adding a setting means editing the test too
- **C18** TESTS, `tests/renderers.test.js:146-164,186-208`, 42 lines, low. (old) repeats of note-model.test.js
- **tests/share** TRIM, 5 lines. "a reference answers with the long provider id" (49-53). the test above it asserts the same object
  - *HOLDS, 5 lines.* Repeat.
- **tests/snapshot-scale** TRIM, 11 lines. "the defaults are the ones asked for". EXPORT_DEFAULTS typed out again; the rest guards blank exports on iOS
  - *HOLDS, 11 lines.* Defaults restated; the A4 test already pins 300 ppi.
- **tests/state-board** TRIM, 6 lines. 555-560. inside 522-553; everything else is load, save and Feed behaviour
  - *WRONG, 0 lines.* C says it is inside 522-553, which never looks at width or height. It came with c4e6c1c1, which stopped Fit from resizing the card.
- **tests/storage-clear** DELETE, 57 lines. all. store-backend.test.js:113-142 runs clearSession() rejecting and resolving; idb.test.js:21 holds that an aborted transaction rejects, and idbClear uses that same tx() helper (idb.ts:246)
  - *HOLDS (delete), 57 lines.* store-backend.test.js runs clearSession() failing and succeeding, and idbBackend.clear goes through the tx() whose abort idb.test.js already drives.
- **tests/teardown** TRIM, 14 lines. 79-86, 132-137. web.test.js:153-160 calls threads([]) for real; the other asks for an exact statement. Line 22 searches the whole of items.ts, not discard(), so it stays green when discard() stops calling a hook: search `body` only
  - *HOLDS, 14 lines.* web.test.js calls threads([]) for real. C is also right that line 22 cannot fail.
- **tests/toolbar** TRIM, 19 lines. 89-94, 104-116. every value is already in the deepEqual tests at 57-87 and 96-102
  - *HOLDS, 19 lines.* Every value is in the deepEqual tests.
- **tests/ts-debt** TRIM, GOOD eeb67403, 45 lines. 27-33, 56-83 and most of the header. the counter reached 0. One test is enough: no module carries @ts-nocheck. "CEILING equals 0" compares a constant with itself
  - *PARTLY, 42 lines.* Keep the "more than 90 modules" line, or the one test left can pass on an empty walk.
- **tests/viewport-mode** TRIM, GOOD 19685f56 2f658724, 67 lines. 125-162, 346-374. exact CSS values (7%, 4.5%, 0.2em 0.45em, 50% 52%) and ids typed out again; a taste change turns them red. sheetBox() is tested for real at 164-194. Keep one line: the panel's ids are held by element-ids.test.js
  - *PARTLY, 55 lines.* Exact looks can go. Keep the lastSheet cache and "no box-shadow on the sheet": they came with f26513bf, which stopped a repaint on every scroll.
- **tests/wallpaper** TRIM, GOOD 0d0d7b16 16d8c3b9 8bad487e, 2 lines. the deepEqual of PALETTE_PIECE. constant restated
  - *HOLDS, 2 lines.* Constant restated.
- **tests/web-route** TRIM, 14 lines. 180-185, 561-568. constants compared with each other; the bend and overlap tests show what they buy
  - *HOLDS, 14 lines.* Constants compared with each other.
- **tests/zip** TRIM, GOOD ccbf80eb, 16 lines. 226-234, 458-464. first is the "inflates to the wrong size" case again (one byte short); second compares a default argument with `{}`
  - *HOLDS, 16 lines.* 167-171 already runs the one-byte-short case.
- **C19** DUP, `tests/session.test.js:17-55, tests/state-notfound.test.js:15-51`, 60 lines, low. each writes its own fake IndexedDB; store-backend, two-tabs and snapshots do the same work with memoryStore() from helpers.js, which keeps the stores apart
  - *HOLDS, 60 lines.* memoryStore() keeps the stores apart; it needs a counter for clear().
- **C20** DUP, `tests/appearance, clean, csp, css-tokens, dark, drawer, element-ids, engine-floor, input, legacy-color, live-cards, menu-keyboard, playback, teardown, vendor (.test.js)`, 25 lines, low. the regex that strips comments from source is written 20 times in 15 files. One `code()` in helpers.js
  - *PARTLY, 10 lines.* Most are single lines, and some strip only CSS comments. An import line replaces each.
- **C21** DUP, `tests/align-riders:12, connections:271, desktop-menu:27, nudge-scope:14, rearrange-fence:16, select-commands:11, settings-panel:60`, 18 lines, low. the same createCommands() stub seven times
  - *PARTLY, 10 lines.* Three lines each, and three of the seven need extra methods.
- **C22** DUP, `tests/ artwork, containers, carved, cfbf, pe, heif, held-photos, packages, preview, mesh-formats, mesh-limits, tiff-worker, pur-builder, budget, document`, 40 lines, low. u16, u32, be32, le32, ascii, png and jpeg builders written per file
  - *PARTLY, 20 lines.* Byte orders and picture contents differ by file.
- **C23** TESTS, `the ranges in this section's table, plus playback 95-105`, 267 lines, low. restated constants, repeats, exact CSS and one duplicate file (storage-clear)
- **C24** BUG, `web/assets/js/canvas/strokes.ts:158-166 (settle), hidden by tests/strokes.test.js "settle brings a long scribble under the point ceiling"`, 0 lines, medium. a stroke that still has over 2,000 points after simplifying is simplified again at double the tolerance until it fits. On the test's own input (6,000 points going up and down by 30) the answer is 2 points: the whole drawing becomes one straight line, after 3.6 s of blocked page. The test passes because it only asks for "at least 2 and at most 2,000". Rare by hand: it needs over 2,000 sharp turns in one stroke. A sine scribble of 6,000 points gave 1,630 points in 27 ms
  - *HOLDS, 0 lines.* Run again: 6,000 zigzag points give 2 points, blocking 6.7 s here; 2,500 points also give 2. A sine line keeps 1,311.
- **C25** BUG, `web/assets/js/canvas/input.ts:1077, tests-browser/gestures.spec.js:255-268`, 0 lines, medium. known and still open: a middle press during a left drag moves into panning and drops the drag with no commit, so the move has no undo step. The browser suite carries it as test.fixme since fec40e61
  - *HOLDS, 0 lines.* The comment in input.ts and test.fixme both say so. Not reproduced in a browser.
- **C26** COMMENT, `tests/*.test.js`, 2200 lines, low. estimate, with the comments inside deleted tests already taken off
  - *PARTLY, 1750 lines.* My 295 against C's 370 is 80%; the same share over 2,200 gives about 1,750. The other files were not opened for this.

### D: CSS, shells, tools

- **D1** DEAD, `desktop/batch-probe.mjs:1-74`, 74 lines, low. A one-off script that opens localhost:6273 and pokes at it. Came in with an unrelated commit (955b8d81, connection lines).
  - *HOLDS, 74 lines.* Playwright script with no caller; research/release-1.0-gaps-2026-10-06.md:381 already calls it a leftover.
- **D2** DEAD, `desktop/favicon-cors.mjs:1-21, desktop/brands.txt:1-24`, 45 lines, low. Two more leftovers from the same commit: a favicon test and a dump of logo paths.
  - *HOLDS, 45 lines.* Same as D1.
- **D3** OVERBUILT, `desktop/ffmpeg-accel.ts:7-14, 27-28, 45, 57, 68, 75, 113-118`, 25 lines, low. `crfToBitrate()` ("No desktop family needs it"), the per-family `quality()` and the `-crf` branch. The app never passes `-crf`.
  - *HOLDS, 25 lines.* transcode() always sends -b:v, never -crf; only a test uses crfToBitrate.
- **D4** OVERBUILT, `desktop/ffmpeg-accel.ts:23-24, 39, 51, 62, 73, 82-83, 120-127`, 14 lines, low. `hwaccel` per family and the "add decode acceleration when there is no filter" branch.
  - *HOLDS, 14 lines.* -vf is always in the list, so the hwaccel branch never runs.
- **D5** OVERBUILT, `desktop/ffmpeg-accel.ts:25-26, 40-44, 52-56, 63-67, 80, 105-111`, 20 lines, low. Nine x264 preset names per family; the app only ever says `medium`. One `preset: 'p4'` string per family is enough. `libopenh264` in SW_H264 is never sent either.
  - *HOLDS, 20 lines.* Only the medium preset is ever sent and libopenh264 never is.
- **D6** TESTS, `tests/ffmpeg-accel.test.js:38-49, 74-79`, 18 lines, low. Three tests that only hold D3 and D4 in place. They go with them.
  - *HOLDS, 18 lines.* tests/ffmpeg-accel.test.js 38-49 and 74-79 only hold D3 and D4.
- **D7** DEAD, `desktop/menu.ts:37, 209, 212`, 3 lines, low. `Row.url` and its `shell.openExternal` branch: no row has a `url`.
  - *HOLDS, 2 lines.* No menu row has a url; the shell import stays for openPath.
- **D8** WRAP, `desktop/menu.ts:174, 185-196`, 5 lines, low. `runMenuItem` returns true or false and nobody reads it; `|| row.role` can never matter because role rows have no id.
  - *HOLDS, 3 lines.* One caller (main.ts:983), which ignores the answer.
- **D9** DEAD, `desktop/chrome/accel.ts:2-3, 6-16`, 5 lines, low. Names for `Plus`, `CommandOrControl`, `Command`, `Control`, `Option`. The menu table only writes `CmdOrCtrl`, `Shift`, `Alt` and letters.
  - *HOLDS, 2 lines.* The names are never written in the menu.
- **D10** TYPES, `desktop/native/matte.ts:19-23, 62-68`, 10 lines, low. A hand-made `Session` type that restates onnxruntime's own `InferenceSession`. matte-child.ts already does `import type { InferenceSession }`.
  - *PARTLY, 8 lines.* InferenceSession can be used, but the output data still needs a cast or an instanceof.
- **D11** DUP, `desktop/boards.ts:38-41 with desktop/board-names.mts:43-51`, 5 lines, low. "Is this file in the boards folder, ignoring case" written twice.
  - *PARTLY, 1 lines.* same and fold are still needed by freePath(); only inFolder can go.
- **D12** DUP, `desktop/boards.ts:45-52 with desktop/files.ts:323-331`, 7 lines, low. "Does this path exist" written twice.
  - *HOLDS, 6 lines.* exists() keeps its trust check and can call one shared helper.
- **D13** WRAP, `desktop/store.ts:54-56, 76-78`, 6 lines, low. `writeFileAtomic` and `writeValue` are one-line passes with one caller each; `StoreName` type is used once, for a cast.
  - *PARTLY, 3 lines.* writeValue has two callers (set, setMany), so "one caller each" is wrong.
- **D14** DEAD, `desktop/package.json:14`, 1 lines, low. `npm run dev` passes `--dev`, which nothing reads. The script is then the same as `start` after a build.
  - *HOLDS, 1 lines.* Nothing reads --dev.
- **D15** DUP, `desktop/main.ts:33 and desktop/menu.ts:14 (old)`, 1 lines, low. `isMac` defined twice in the main process. Listed in refactor-2026-10-08 phase 5.
  - *PARTLY, 0 lines.* Sharing it needs an import, so no net line.
- **D16** COMMENT, `desktop/ (all files)`, 110 lines, low. About 110 lines. Worst: files.ts:124-130 says "Two overloads" and there are none; native/ffmpeg.ts:7-15 and 161-170 tell what "used to be a promise made here"; format.mts:1-38 argues for 38 lines; electron-builder.yml:17-36 and 42-56 argue the same exclusions twice; tsconfig.json carries about 25 lines.
- **D17** BUG, `desktop/main.ts:1013-1022`, 0 lines, medium. Several files opened from the system at once (select three .mbrd or pictures, Open with mbrd): if one cannot be read, `Promise.all` throws, none of them opens, and only the log says so. A single unreadable file also shows the user nothing. Fix: read each on its own, open what worked, toast the rest. files.ts:166 (`pickImport`) has the same all-or-nothing shape.
  - *PARTLY (bug), 0 lines.* Pictures never come this way, but several boards in one argv do fail together and one unreadable file is silent (main.ts:1013-1022).
- **D18** BUG, `desktop/backups.mts:20-24 with desktop/boards.ts:122-137, and mobile MbrdBackups.java:60-65 with MbrdBoards.java:99-119`, 0 lines, medium. Earlier copies are kept in a folder named from a hash of the board's path. Renaming the board renames the file but not that folder. Input: a board with five earlier versions, change its title. Result: "Earlier versions" is empty, and the old copies stay on disk under the old name.
  - *HOLDS (bug), 0 lines.* Desktop: folderFor() hashes the path and rename() moves only the file. Phone: MbrdBackups.java:64 hashes the path too and MbrdBoards.java:99-119 renames only the file, so old versions are lost from view after a rename on both.
- **D19** BUG, `desktop/store.ts:54-56, 96-100`, 0 lines, low. Every write uses its own temp name (`<key>.<uuid>.tmp`), `keys()` hides `.tmp`, and nothing ever deletes one. Kill the app during a write of a big asset and that file stays forever. boards.ts:83-93 already cleans its own kind.
  - *HOLDS (bug), 0 lines.* keys() hides the .tmp files and sweepTrash() takes only .trash- folders.
- **D20** SWALLOW, `desktop/store.ts:93-96`, 0 lines, medium. `unlink(...).catch(() => {})` drops every error, not only "file not there". A delete refused because the file is locked is reported as done, and the value is back at the next start. Should ignore ENOENT only.
  - *HOLDS, 0 lines.* del() swallows every unlink error, where the web backend rejects.
- **D21** BUG, `desktop/updates.ts:459-479`, 0 lines, low. Linux AppImage after a release that has only Windows and Android (that is what `save.bat release` makes): Check for updates says "mbrd could not check for updates. Check the connection. the release has no mbrd-linux-x64-...AppImage". It should say there is nothing for Linux yet.
  - *HOLDS (bug), 0 lines.* updates.ts:462 throws "the release has no ..." and the catch blames the connection.
- **D22** TESTS, `desktop/test/smoke.spec.ts:109-128`, 0 lines, low. "the window boots with no error" attaches its console listeners after `ready()` has already waited for the boot, so a boot error is never seen. The test can hardly fail. Attach them in `launch()`, on `app.on('window')`.
  - *HOLDS, 0 lines.* The listeners are attached after ready() and Playwright does not replay earlier events.
- **D23** LEGACY, `desktop/trust.mts:26-37, 69-78`, 20 lines, medium. One-time carry-over of trusted paths from an older shelf.
  - *HOLDS, 20 lines.* Added 2026-09-24 (1fc2caf3); an install older than that loses trust in boards kept outside the folder.
- **D24** DEAD, `mobile/android/app/src/main/res/drawable/ic_launcher_background.xml, res/drawable-v24/ic_launcher_foreground.xml, res/values/ic_launcher_background.xml`, 208 lines, low. Android Studio's template robot icon. The real icons are the `@mipmap/` PNGs.
  - *HOLDS, 208 lines.* No reference to drawable/ic_launcher or color/ic_launcher.
- **D25** DEAD, `mobile/android/app/src/main/res/layout/activity_main.xml, app/build.gradle:66`, 13 lines, low. Template layout nobody inflates, and the coordinatorlayout library only it uses. Capacitor's own layout comes with its library.
  - *HOLDS, 13 lines.* Keep variables.gradle:7, which Capacitor's own build may read.
- **D26** TESTS, `mobile/android/app/src/test/java/com/valjdakosta/mbrd/ExampleUnitTest.java`, 18 lines, low. The template's "2 + 2 = 4".
  - *HOLDS, 18 lines.* No reader.
- **D27** DEAD, `mobile/android/app/build.gradle:12, 75-76, 82-89, mobile/android/build.gradle:11`, 13 lines, low. Settings for device tests that do not exist, and for Google push messages.
  - *HOLDS, 13 lines.* No androidTest folder and no google-services.json.
- **D28** DEAD, `mobile/android/app/src/main/res/values/strings.xml:5-6`, 2 lines, low. `package_name`, `custom_url_scheme` from the template.
  - *HOLDS, 2 lines.* No reader in mobile/ or in Capacitor's Android source.
- **D29** OVERBUILT, `.github/workflows/release.yml:333-363, MbrdBytes.java:41, 227-229, MbrdWebViewClient.java:173, mobile/README.md:210-216`, 40 lines, low. Steps for an FFmpeg build for Android that was never written. They skip on every release.
  - *HOLDS, 40 lines.* A stub for group N, which research/todo-2026-09-14.md:15 still plans, so the maintainer decides.
- **D30** OVERBUILT, `MbrdBytes.java:294-310`, 4 lines, low. `reset(boolean deletePartial)`: all three callers pass true.
  - *PARTLY, 1 lines.* True at all three callers, but removing it only shortens conditions.
- **D31** DEAD, `BoardActivity.java:424-431`, 3 lines, low. `Palette.ink3` is set and never read.
  - *PARTLY, 1 lines.* ink3 is one local plus parts of longer lines.
- **D32** IMPOSSIBLE, `MbrdUpdate.java:212, 349, 372, 385`, 6 lines, low. `cancelled` is a fresh `false` that nobody can set, so the "cancelled" throw cannot happen.
  - *HOLDS, 4 lines.* Both callers pass a fresh AtomicBoolean(false) that nobody keeps, so cancelled.get() is always false (the argument lines only get shorter).
- **D33** IMPOSSIBLE, `MbrdBackups.java:73-75`, 3 lines, low. A fallback for a phone with no SHA-256. Every Android has it (it is a required algorithm).
  - *PARTLY, 0 lines.* True that the fallback never runs, but NoSuchAlgorithmException is a checked exception, so Java needs the catch (or a throws) anyway.
- **D34** DEAD, `MbrdWebViewClient.java:198-211`, 4 lines, low. `reason()` names 200 and 403, which are never answered through it.
  - *HOLDS, 4 lines.* Callers of status() and text() send only 400 and 404.
- **D35** DUP, `MbrdBackups.java:45-49, MbrdFiles.java:339-345, MbrdRoot.java:192-199 and 274-278, MbrdUpdate.java (install)`, 25 lines, low. The same "copy stream to stream" loop five times. Also `readAll` twice (MbrdShell.java:161, MbrdUpdate.java:491) and bytes-to-hex twice (MbrdUpdate.java:530, MbrdBackups.java:67). One small helper class.
  - *PARTLY, 15 lines.* The copy loop is in five places, but the two readAll differ on purpose (one has a ceiling for network input), install() writes into an installer session, and two copies fsync; a shared helper keeps about 10 lines.
- **D36** COMMENT, `mobile/ (Java and README)`, 60 lines, low. Wrong, not only long: BoardActivity.java:87-90 speaks of a dialog that is not there and "six hours" (it is a day); mobile/README.md:223-227 says six hours, "asks first" and a progress bar; README:268 speaks of a private source repository. BoardActivity.java:220-226 tells what "They used to" be.
- **D37** BUG, `MbrdBoards.java:74-94`, 0 lines, low. The desktop's list deletes old `.mbrd-tmp` files (boards.ts:83-93); the phone's does not. Input: the app is killed while it writes a 300 MB board. Result: a 300 MB `<name>.mbrd.mbrd-tmp` stays in Documents/mbrd for good.
  - *HOLDS (bug), 0 lines.* mbrd-tmp is written at MbrdBytes.java:213, 225, MbrdFiles.java:338 and MbrdRoot.java:107 and swept nowhere on the phone; desktop/boards.ts:83 sweeps.
- **D38** BUG, `MbrdUpdate.java:115-145`, 0 lines, low. Two quick presses on Update queue the install twice. The second finds the file already deleted and says "Android did not take the update", although the first one worked.
  - *HOLDS (bug), 0 lines.* NET runs one job at a time and the second job was queued with the same file; the first deletes it, so the second throws and says Android did not take the update, unless the page blocks a second press (see note below).
- **D39** COMMENT, `.github/workflows/ci.yml:1-178`, 70 lines, low. About 100 of 178 lines are comments, most of them history: "the leg this repository spent its whole life without", a quote of an old CLAUDE.md line ("There is no CI leg to catch it either"), the old "Pages demo".
- **D40** COMMENT, `.github/workflows/release.yml:1-561`, 60 lines, low. History again ("They used to go to..."), and line 4 sends the reader to "save.bat option 1": release is option 3.
- **D41** COMMENT, `save.bat (whole file)`, 150 lines, low. About 250 of 668 lines are `rem`. Many tell what the script did before: "Everything below used to say", "It used to be", the v0.187 story, "It used to run after every commit". Keep the ones about cmd traps (line 70-72).
- **D42** COMMENT, `desktop.bat, mobile.bat, server.bat, tools/serve.py`, 75 lines, low. desktop.bat about 40, serve.py about 25 ("It used to be handed", and it names main.js, which is main.ts now), server.bat 6.
- **D43** DEAD, `save.bat:77, 79, 80, 382`, 5 lines, low. Aliases `--force`, `--commit`, `--no-push`: written nowhere else, not in the usage text and not in CLAUDE.md. `--force` pushes with force on the first try, which nobody should reach by accident.
  - *HOLDS, 4 lines.* FORCE_MODE has no other setter, so it goes with --force; :forcepush stays, since the failed-push question (save.bat:430) uses it.
- **D44** DEAD, `.oxlintrc.json:40-50`, 11 lines, low. Ignore patterns for `.agent`, `.agents`, `.claude`, `.codex`, `graphify-out` and more. The lint script only looks in web, tests, tests-browser, tools, desktop and two mobile folders.
  - *PARTLY, 11 lines.* The lint script never looks there, but a bare oxlint run or an editor plugin from the root would.
- **D45** DUP, `desktop.bat:143-177 with save.bat:630-659`, 30 lines, low. The portable build written twice, with its own install and build steps each. `desktop.bat portable` can `call save.bat portable` and then start the app.
  - *PARTLY, 8 lines.* save.bat portable installs nothing and ends in a pause unless QUICK is set, so a plain call would stop and wait.
- **D46** LEGACY, `.github/workflows/release.yml:533-561`, 29 lines, medium. Copies every release to the old `mbrd-release` repository for installs from before the move.
  - *HOLDS, 29 lines.* Built to be retired by removing its secret; only the maintainer knows when no old install is left.
- **D47** OVERBUILT, `tools/gen-screenshots.mjs:179-210`, 30 lines, low. A hand-written ZIP writer. `writeZip()` in web/assets/js/storage/zip.ts:223 does this, and Node 22 imports .ts directly (grime-shots.mjs and the palette tools already do that).
  - *HOLDS, 28 lines.* storage/zip.ts loads in plain Node (the tests do it) and writeZip takes byte arrays.
- **D48** OVERBUILT, `tools/gen-screenshots.mjs:22-34, 219-287`, 50 lines, low. Starts Edge, waits for its debug port and speaks CDP by hand. Playwright is in desktop/node_modules, and tools/smoke.mjs already loads it from there.
  - *HOLDS, 45 lines.* Playwright can start the installed Edge with a channel option, and smoke.mjs already loads it from desktop/.
- **D49** OVERBUILT, `tools/gen-og.mjs:23-30, 48-58`, 12 lines, low. The same browser list and command-line shot. With Playwright: `setContent`, `document.fonts.ready`, `screenshot`. Drops the 200 px margin trick and the 4 s time budget.
  - *HOLDS, 12 lines.* Same, with setContent and document.fonts.ready.
- **D50** DUP, `tools/grime-shots.mjs:118-127 with web/assets/js/storage/zip.ts:55`, 10 lines, low. A second CRC-32. Export already exists.
  - *HOLDS, 9 lines.* The crc32 export exists and the file already imports .ts modules.
- **D51** DEAD, `tools/gen-formats.mjs:95, 97`, 2 lines, low. Writes `CSV_EXTS` and `DOC_EXTS` into import/formats.ts; no file reads them. (`CATEGORIES`, `FAMILIES`, `EXT_NAME` are read inside formats.ts only and need no `export`.)
  - *PARTLY, 1 lines.* Only CSV_EXTS is unread. DOC_EXTS is imported by desktop/files.ts:17 and used at :88, and CATEGORIES and FAMILIES at :16, so dropping them or their export breaks the desktop build. D searched only web/ and tests/.
- **D52** DUP, `tools/gen-tier-palettes.mjs:14-43, tools/preset-oklch.mjs:7-35, tools/gen-dark-palettes.mjs:10-32`, 35 lines, low. Three parsers of tokens.css, each with its own list of tokens. One small `tools/palettes.mjs`.
  - *PARTLY, 20 lines.* Three parsers, but they differ (tier selectors, dark twins, a worked-out Harsh sheet), so a shared file saves less.
- **D53** COMMENT, `tools/ (all)`, 60 lines, low. gen-patch-page.mjs:61-68 is an old comment with a new one pasted into its middle ("which is the whole of the rule: the wrap is a // Continuation line"), and :157-177, 198-204, 222-229, 269-276 are essays; line 162 says "the twenty stylesheets", there are 27. gen-stickers.mjs:170-187 is copied into the shipped stickers.svg. gen-app-icons.mjs:36-38 tells an old bug.
- **D54** BUG, `tools/preset-oklch.mjs:9-13`, 0 lines, low. Reads the palettes from the whole of tokens.css. The other two tools stop before the `@supports not` block, because it lists every palette again. Here `:root[data-palette="orca"]` matches twice, and only the missing hex values in the second copy keep the numbers right.
  - *HOLDS (bug, worse than described), 0 lines.* Run: the second copy of each palette in the @supports block overwrites the first with no colours, so the hue table prints NaN for absinthe, tearose and orca. Also goes away with D60.
- **D55** COMMENT, `web/index.html`, 60 lines, low. Wrong ones: :94-96 tells the reader to add a new sheet to SHELL by hand (tools/gen-shell.mjs writes it); :56 says this repository is private (CLAUDE.md says it must be public); :10, 181, 241, 259, 276, 283, 284 and others name `main.js`, `viewport.js`, `grid.js`, all .ts now; :305 "Tick marks removed"; :1019-1020 explains why lines were not re-indented.
- **D56** COMMENT, `web/oauth.html:3-46`, 32 lines, low. 44 lines of comment over a page of two sentences. "a ninth hash" is out of date. The load-bearing part is: no script, no app, the address may not move.
- **D57** COMMENT, `web/privacy.html:3-38`, 22 lines, low. 36 lines about a page. "It costs about three kilobytes" (it is over 12).
- **D58** COMMENT, `web/_headers:1-127`, 55 lines, low. :33-34 says patch.html carries the boot-rescue script; it does not any more. :38-39 says "both wasm payloads" are two; seven workers are listed below.
- **D59** DUP, `web/lab.html:301-578`, 0 lines, low. A second copy of the whole palette extractor (tables, vote, roles, dressing), about 280 lines, so the dials can move its constants. A note at the top of the page says when it has drifted. Not removable without making pigments.ts take its constants as arguments; listed so nobody edits one and not the other.
  - *HOLDS, 0 lines.* A listed copy, nothing to remove.
- **D60** LEGACY, `the 22 @supports not (color: color-mix(...)) blocks at the foot of the sheets, tokens.css section 7 (1871-2049), web/assets/js/ui/legacy-color.ts (217), appearance.ts:32, 640, tests/legacy-color.test.js (310)`, 970 (440 CSS, 219 JS, 311 tests) lines, low. **The biggest item.** A second palette for WebKit below 16.2. The project's own floor is Safari 16.4: below it "Not supported. Cannot open a .mbrd" (research/docs/browser-support.md:17). Nobody the app supports ever reads this code, and every new color-mix() has to be written twice because the test says so.
  - *HOLDS, 960 lines.* Below the 16.4 floor (WebKit got color-mix in 16.2), one caller, and the tools and appearance test still work without the block. The @supports blocks are 327 lines plus their comments. Medium because browser-support.md:36-60 describes the fallback as a deliberate choice, so that text must change too and the maintainer must say yes.
- **D61** DEAD, `sidebar.css:777-810`, 34 lines, low. All rules for a native `<select>` in a panel: the chevron, the lane, the hover. The app has none left.
  - *HOLDS, 32 lines.* No native select on any page that loads sidebar.css.
- **D62** DEAD, `dialog.css:54-72`, 19 lines, low. `#ask-field[type="color"]`, the colour variant of the question dialog. Colours are asked for by pickColor().
  - *HOLDS, 19 lines.* No ask() call passes type color.
- **D63** DEAD, `tokens.css:426, 991, 1181 and the list in ui/look.ts`, 4 lines, low. `--t-display`: set three times, read nowhere. A saved board that carries it loses nothing.
  - *HOLDS, 5 lines.* Read nowhere. D missed a third place: AXIS_TOKENS in web/assets/js/layout-settings.ts:36, which tests/appearance.test.js checks, so removing only two would fail the test.
- **D64** DEAD, `web/assets/js/canvas/mobile-frame.ts:67, 69, 70`, 3 lines, low. Writes `--mobile-board-left`, `-top` and `-bottom` on the board's element each time the frame moves. Only `--mobile-board-width` is read. A custom property write on that element makes the browser recheck styles under it.
  - *HOLDS, 3 lines.* Only --mobile-board-width is read.
- **D65** DEAD, `tokens.css:1001-1005, 952, 1086, 1114, 1124-1127, 1141, 1158-1159`, 22 lines, low. Tier values equal to the base they override (the Softish shadows; Harsh lift, tilt, grow, selection line and corner), and `--accent-fg: #fff`, which line 1439 of the same selector always overrides.
  - *PARTLY, 20 lines.* tokens.css:1126 (--btn-lift: 0px) is NOT equal to the base (-1px); removing it gives Harsh a lift on hover. The others compare equal, and --accent-fg at 1086 always loses to 1439.
- **D66** DEAD, `rules with no effect: canvas.css:16-17 (defaults), 395 (will-change: transform, always overridden by chrome.css:17), 900 (#web path.thread, covered by the line above), 1028-1031 (opacity: 1); clean.css:125, 396 (image-rendering: auto), 499 (same cursor as 476), 1037-1040 with 1052; drawer.css:52; editor.css:530-531, 544, 554, 570, 822-823; library.css:407; mobile.css:1749, 1757-1759 (overridden four lines later), 1765-1767, 1294; sidebar.css:857-861 the #pick-hue parts (color-picker.css:93-97 wins); timeline.css:271, 313 (nothing sets a transform there); viewer.css:149-153`, 45 lines, low. Declarations that restate a default, restate an earlier rule, or always lose.
  - *PARTLY, 42 lines.* Sampled about two thirds and they hold, except that clean.css:1039 (cursor: default on an out tool) still works and must stay.
- **D67** DEAD, `chrome.css:694, 699, 719 and landscape.css:151, the #timeline-strip half of each selector, and the comments about "two bars" at chrome.css:434-453, 684-687, 704-717`, 35 lines, low. The Timeline is docked over the whole foot now and reads neither `--foot-left` nor `--foot-right`; only the player does. Rule 2 under "Two ordering rules" in CLAUDE.md says the same outdated thing, and chrome.css:714 speaks of a 720px rule timeline.css does not have.
  - *PARTLY, 28 lines.* Nothing in the strip reads --foot-left or --foot-right, but the selectors only get shorter; the lines are comments, and chrome.css:434-453 already says the Timeline has moved.
- **D68** DUP, `chrome.css:751-819 with mobile.css:1164-1217, media/transport.ts:24`, 50 lines, low. The wavy seek line twice, once as `.np-line-*` and once as `.pw-line-*`, rule for rule, with `--np-progress` and `--pw-progress`. `seekInnerHTML(prefix)` has a parameter only for this. One set of `.seek-line` classes.
  - *HOLDS, 50 lines.* Rule for rule; the only difference is a 22% or 20% line colour.
- **D69** DUP, `sidebar.css:121-149 with 163-188; sticker-pad.css:11-40 with mobile.css:1059-1088; drawer.css:160-188`, 45 lines, low. The same sliding sheet (paper, hairline, corner, shadow, off the edge, in on --ease-back) written five times. A shared rule with only the side, the width and the height left per panel.
  - *HOLDS, 45 lines.* Five copies. Write it as a plain selector list, not :is(), or the two class-based windows gain id strength.
- **D70** DUP, `chrome.css:904-964 (#tour), 1262-1304 (#tour-editor); wallpaper.css:128-165`, 40 lines, low. The bar at the foot and its rise from under the edge, three times. (`#tour`, `#tour-editor` and `#nowplaying` are also each split into two blocks.)
  - *HOLDS, 32 lines.* Three copies; the wallpaper bar has a different curve and no scale.
- **D71** DUP, `sidebar.css:317-343 .sheet-btn with chrome.css:835-867 .np-qbtn, 1030-1060 #tour button; mobile.css:1219-1248 .pw-btn`, 55 lines, medium. One round icon button written four times. Put `.sheet-btn` on the buttons.
  - *PARTLY, 40 lines.* .pw-btn is a 34px button with its own glyph size, so it keeps a rule.
- **D72** DUP, `dialog.css:621-638 (#darkroom), color-picker.css:10-32 (#pick), viewer.css:15-27 with the shared sheet block dialog.css:9-25`, 25 lines, low. The same dialog dressing and backdrop again. Add the ids to the shared selector.
  - *HOLDS, 20 lines.* #viewer needs padding 0 and its width kept.
- **D73** DUP, `dialog.css:86-97 .lp-input with 38-52 #ask-field; color-picker.css:136-148 #pick-hex`, 18 lines, low. One text field three times.
  - *HOLDS, 15 lines.* #pick-hex is 38px high, the others 35px.
- **D74** DUP, `chrome.css:1174-1218 #pick-done with clean.css:1133-1177 .clean-x`, 30 lines, low. "in #clean-top's ✕ idiom": the same button in both files.
  - *HOLDS, 28 lines.* Same button; only the padding and the position differ.
- **D75** DUP, `mobile.css:248-270 with 856-877`, 14 lines, low. The pick circle and its tick on a Feed tile and on a Playlist row; two sizes differ.
  - *HOLDS, 14 lines.* Same rule, two sizes and the offsets differ.
- **D76** DUP, `viewer.css:249-318 (.viewer-md) with 504-521, 549-560 (.doc-flow, .doc-table) and editor.css:653-700 (.ed-page)`, 30 lines, medium. Headings, quotes, code and tables of a read document styled three times with small unplanned differences (1.7em, 1.6em, 1.7em).
  - *PARTLY, 15 lines.* Colours and code blocks repeat, but the sizes differ in most headings and "unplanned" is a guess.
- **D77** DUP, `canvas.css:422-497 with 637-688`, 24 lines, low. `#mobile-board-title` and `.title-name` repeat about 15 declarations, the not-wrapping rule and the editing rule.
  - *HOLDS, 18 lines.* Same wrapping and stretch rules; font-size and position differ.
- **D78** DUP, `cards.css:551-564 with 569-590, 831-841 with 879-900, 1096 with 1133 and 1151; canvas.css:736; items.css:492-496 with media.css:261-272; dialog.css:312-327; clean.css:103 with 444`, 30 lines, low. One selector split over two or three blocks, or the same resets for two card types.
  - *HOLDS, 20 lines.* The split blocks are there; several are only two or three lines each.
- **D79** DUP, `40 places in 12 sheets, 8 each in library.css, sidebar.css and 9 in dialog.css`, 60 lines, medium. `outline: var(--sel-line) solid var(--select); outline-offset: ...` by hand for each control, often after a `:focus { outline: none }`. One rule in base.css for `:focus-visible` with `--ring-in` for the inset ones.
  - *PARTLY, 40 lines.* 40 places by count, but many share a line with a background or colour rule, and a :focus rule with an id beats a rule in base.css.
- **D80** OVERBUILT, `quality.css, tokens.css, ghosts.css`, 15 lines, medium. The pair `:root[data-quality="light"]:not([data-q-x]), :root[data-q-x="off"]` about 15 times, because the script in the head writes only the level and ui/quality.ts writes the flags later. If the head script wrote the flags, each would be half.
  - *HOLDS, 15 lines.* index.html:145 writes only the level; ui/quality.ts:34-38 writes the flags later. Changing it changes the CSP hash.
- **D81** OVERBUILT, `!important outside quality.css: canvas.css 4, tokens.css 8, wallpaper.css 5, status.css 2, landscape.css 1, sidebar.css 1, clean.css 1`, 0 lines, medium. (old) research/refactor-2026-10-08.md:156 says keep it only in quality.css.
  - *PARTLY, 0 lines.* Several of these beat inline styles or a universal rule (canvas.css:752 says so), so they cannot simply go.
- **D82** OVERBUILT, `the phone width: chrome.css:286, 718, mobile.css:1396, editor.css:515; the sideways-phone query in full at mobile.css:1396, editor.css:515, landscape.css:11`, 0 lines, medium. (old) refactor-2026-10-08.md:155. The long query is also SIDEWAYS in util.ts, so four copies must stay equal.
  - *HOLDS, 0 lines.* True; CSS media queries cannot share a value, so there is nothing to remove.
- **D83** LEGACY, `mobile.css:1922-1933`, 12 lines, medium. "Landscape on a phone": landscape.css does this now. What is left of it reaches only a low mouse window.
  - *WRONG, 0 lines.* The rule still reaches phones the landscape sheet leaves out: windows under 601px wide (a 568px phone sideways), split screen under 5:3, and any window under 480px high.
- **D84** COMMENT, `all sheets`, 3040 lines, low. 31% of the CSS is comment, and about half of that tells history or argues with a version that is gone. Suggested cut per file: tokens 640, chrome 400, canvas 380, mobile 380, cards 360, clean 290, item-chrome 80, dialog 70, items 70, sidebar 60, quality 50, editor 35, drawer 25, timeline 25, viewer 20, ghosts 20, fences 20, all others 95. Examples: mobile.css:1325-1357 is 33 lines about a rule that was removed; 1282-1289 about a player that was removed; 1566-1582 about labels that were hidden once. chrome.css:521-546 tells three past versions of one `visibility`.
- **D85** BUG, `quality.css:393-405`, 0 lines, low. `prefers-contrast: more`, meant to darken what is behind a dialog. (1) The list leaves out `#link-props` and `#export-opts`, so Link properties and Save image keep the 34% backdrop. (2) It mixes from `--ink`; the dialogs use `--scrim`. In the dark `--ink` is near white, so with more contrast asked for the board goes 78% white behind the dialog instead of black.
  - *HOLDS (bug), 0 lines.* The list lacks #link-props and #export-opts and mixes from --ink, while dialog.css:21-25 uses --scrim, which is black in the dark (tokens.css:1511). By reading only.
- **D86** BUG, `chrome.css:1058 with 1040; mobile.css:1267 with 1232`, 0 lines, low. A dead button looks the same as a live one. In the tour bar (first and last stop) and in the Playlist window's transport (first and last track) the disabled colour is `--ink-3`, which is also the colour at rest. The comments there say "it has to look dead". The zoom bar does it right: half of `--ink-3` (chrome.css:89).
  - *HOLDS (bug), 0 lines.* Rest and disabled are both --ink-3 in both places; the zoom bar uses 55% of it. By reading only.
- **D87** DEAD, `mobile/android/app/src/main/res/values/styles.xml:12-17`, 6 lines, low. Style `AppTheme.NoActionBar`, from the template. The manifest uses only `AppTheme.NoActionBarLaunch`.
  - *HOLDS, 6 lines.* One definition, no user.

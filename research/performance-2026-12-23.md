# Performance audit, 23 December 2026

**Status: built on the branch `performance`, not merged.** Android is not
measured. What was built, what was left out and why is in "What was built" and
"The second round" below; the rest of this file is the audit as it was delivered.

## The second round

Two asks: the three rows the first round left (the whole board in view, Select
all, Rearrange), and a folder of 459 photographs that sat on "Reading 459 files"
for minutes.

### A folder of photographs

459 JPEGs, 24 megapixels each, 1.1 GB, on a hard disk, dropped as a folder:

| | before | now |
| --- | --- | --- |
| cards on the board, files cached by Windows | about 64 s | 0.7 s |
| cards on the board, disk cold | not measured | 2.8 s |
| every photo read and sharp | the same 64 s | 20-24 s cached, 30-34 s cold |

The 64 s is worked out from 60 photos in 8.4 s; `main` took 11.9 s for those.

- **Cards land from the headers** (`import/fill.ts`), each showing the small
  picture the camera left in the file. The files are read, hashed and copied
  after, up to eight at once. Until then a card holds a stand-in id, which
  `realIds()` in `storage/assets.ts` keeps out of everything written down.
- **What waits until the photos are read**: the autosave, a save or export, the
  cloud, Optimise, the board's picture, and opening another board. An edit made
  meanwhile waits with them, so the tab asks before it closes, and the apps hold
  their closing for up to a minute.
- **No stand-in may be left behind.** When a drop has been read, `fillRecorded()` in
  `state.ts` goes through the history, the other boards of the file and the
  clipboard. A review found the hole this closes: a photo deleted while the rest
  were being read could put its stand-in in the `.mbrd`, which then did not open.
- **The decode**: an `ImageDecoder` reads a JPEG at a half or an eighth of its size,
  22 ms against 105. Checked against the old one for all eight EXIF turns: the
  average difference is 0.3 of 255.
- Six files or fewer, anything but JPEG, and a board with a missing file go the old
  way. A mixed drop lands in two steps, so it takes two undos.
- **What is left is the disk**: 1.1 GB at about 50 MB/s is over 20 s.

### Large boards

500 cards at Full with the whole board in view, `performance` before and after.

| | before | now | slowed 4x, before | slowed 4x, now |
| --- | --- | --- | --- | --- |
| pan | 42 fps | 221 fps | 9 fps | 133 fps |
| zoom | 27 fps | 224 fps | 2 fps | 32 fps |
| select all, page frozen for | | | over 6 s | 1.6 s |
| delete a photo, frozen for | | | 1.9 s | 0.3 s |
| undo that | | | 2.3 s | 0.9 s |
| open the sidebar, frozen for | | | over 6 s | 1.4 s |
| rearrange, frozen for, twelve runs | 1.05 s | 0.4 s | crashed the tab | crashed it one time in two |

The crash comes with DevTools' slowing down: twelve rearranges in a row at full
speed, on each version, had none, and memory stayed level.

- **Pan and zoom** (`carried()` in `canvas/viewport.ts`): Chromium sorted every
  card into layers again on every frame. A paused animation on the board makes it
  hand the move straight to the compositor. Chrome, Edge and the Windows app with a
  mouse; phones and other browsers move the board as before. While moving at
  exactly 100% the connection lines are a touch softer.
- **`:has()` on the root**, asked again on every change of the page, restyled every
  card. It is a class now, and `tests/clean.test.js` keeps it out.
- **Select all**: with more than 24 cards selected the resize handles are made as
  the pointer comes near. A card keeps its number in the stack when others come
  and go.
- **Rearrange**: the arrangements look only at nearby cards. The positions are the
  same to the last digit.
- Thirty random edits on both versions left the same board, stack, rings and undo.

## What was built

Same machine and kind of board as under "Measured": 500 cards at Full, 200 steps of
history, 50 lines. Middle of three rounds, `main` against the branch, in ms.

| | main | branch |
| --- | --- | --- |
| cards mounted at 100% | 501 | 53 |
| pan at 100%, a frame | 150 | 6 |
| zoom around 100%, a frame | 126 | 8 |
| move a card, to the next frame | 82 | 30 |
| undo | 102 | 34 |
| duplicate | 101 | 46 |
| delete | 147 | 60 |
| jump on the Timeline | 163 | 97 |
| routing 120 lines after a move: longest block | 170-190 | under 50 |
| import of twelve 12-megapixel photos | 1,390 | 1,050 (noisy) |
| apps: opening a 300 MB board | 1,670 | 860 |
| board list: longest block as it opens | 77 | under 50 |

### On an imitated cheap laptop

The page's processor slowed 4x, the browser held to two cores, 1366x768, the
same graphics card. Not a real laptop: its own graphics chip would be slower.
500 cards at Full, `main` against the branch, one round:

| | main | branch |
| --- | --- | --- |
| pan at 100% | 2 fps | 99 fps |
| zoom around 100% | 2 fps | 69 fps |
| pan, whole board in view | 16 fps | 17 fps |
| move a card | 135 ms | 69 ms |
| undo | 136 ms | 80 ms |
| duplicate, page frozen for | 2.9 s | under 50 ms |
| select all, whole board in view, page frozen for | 0.7 s | 0.75 s |
| rearrange, page frozen for | 2.2 s | 2.3 s |

At 100 cards: pan at 100% 37 to 91 fps, or 36 to 54 with no graphics card at all.
With no graphics card, so the processor draws everything (checked: compositing
and raster both in software), 500 cards: pan at 100% 3 to 45 fps, zoom 2 to 37.
With the whole board in view nothing changes, over six rounds: pan 14 fps, Select
all freezes the page 2.2 s. Rearrange: 3.6 and 3.4 s, two rounds. Other work kept
the PC half busy, so these are on the slow side.

Balanced and Light do not rescue the last three rows: a busier run, with other
work on the PC, gave the same picture at every level. **Those three are what is
left:** the whole board in view, Select all, and Rearrange. The Balanced shadow
layer doubles panning at 60% and 100% (28 to 59 and 34 to 73 fps) and does
nothing with the whole board in view.

- **1 Off-screen cards** go when the view settles. A card now keeps the lean it was
  dealt when it leaves the screen; before, it came back at a new angle, and every
  line was routed again because of it.
- **2 Shadow layer** only at Balanced, only while the board moves, only with a
  mouse. Always on, it changed the picture at rest; while moving it changes how
  note text is smoothed, so Full does not get it.
- **3 Palette**: a duplicate of a sampled picture no longer redraws the colours. The
  crossfade was not built; it looks different halfway.
- **4 Import**: one full decode per photo instead of three. Cards still arrive
  together, because the arrangement needs every size first.
- **5 Opening in the apps**: the pictures are proved by their SHA-256 alone.
- **6 Timeline strip**: only the marks that changed are redrawn.
- **9 Board list**: its picture of the board is drawn after the list is on screen.
- **10 3D models**: a move reads no file; a resize still takes a new still.
- **12 Lines**: the pass runs in 8 ms slices and paints once; the order is fixed
  when it starts, so the lines come out as before.
- **Small ones**: the marquee, the card count, and a pan that owes no route.

Left out, after measuring or reading closer:

- **7, 13**: 1-7 ms an edit with 300 steps. Not worth the risk to undo and saving.
- **8 Viewer copy first**: built and taken out. The photo got its size at about
  250 ms instead of 105, because two pictures loaded at once.
- **11, 15 Dragging**: under 1 ms of script and 6 ms of style a move on the PC.
  Worth another look on a phone.
- **14 Web board switch from slices**: needs proof that Firefox and Safari keep the
  stored file alive after its row is replaced. If not, pictures are lost.
- **16 No handles when zoomed out**: moves the wait from Select all to the zoom in.
- **Compiled-code cache in the Windows app**: the browser may run old code after an
  update of the same length. **The closed settings panel** (7 ms) stays, since the
  command box reads its values. **A web pan saving the board** costs under 6 ms.
- **A drop places cards twice** was not looked at again.

The question was "make everything faster", on Windows, Android and the web. Three
readers went over the canvas, starting and storage, and the interface; a fourth
tried to refute each finding; the main session measured the running app and
tested the biggest causes on patched copies of the bundle outside the repo.

**The rule for the look**, from the maintainer: Full changes nothing visible.
Balanced may drop detail only while moving. Light may lose effects, within
reason. The grid dots never hide while moving.

## The short version

Zoomed in on a big board, panning can be about 25 times faster, from one small
fix. A board opens framed whole, so every card is mounted, and zooming in never
takes the ones off screen away again. Everything after that pays for all of them.

100x is not available for motion: a frame cannot come faster than the screen
shows it. After the fix panning is under 7 ms a frame, faster than 120 Hz needs.

## Measured

Edge on the desk PC (Ryzen 5 5600X, RTX 5070 Ti), 1600x900, Full quality, a
generated board: 60% photos, 25% notes, 15% swatches, one line per ten cards. The
board is opened, then zoomed in. Middle value of three runs, ms per frame.

| 500 cards | now | fix 1 | fixes 1 and 2 |
| --- | --- | --- | --- |
| cards mounted at 100% | 501 | 53 | 53 |
| pan at 50% | 171 | 20.5 | 8.1 |
| pan at 100% | 146 | 5.8 | 5.6 |
| zoom around 100% | 140 | 6.5 | 6.1 |
| select one card, to the next frame | 30 | 4.4 | 5.4 |

At 120 cards, fixes 1 and 2 together: pan at 50% 15.4 to 5.9, pan at 100% 11.9
to 5.7, zoom 16.2 to 5.9.

With the whole board in view, 500 cards (fix 1 cannot help there):

| action | time to the next frame | page blocked |
| --- | --- | --- |
| Select all | 230-380 ms | 280-430 ms |
| Duplicate a photo | 90-340 ms | 1,200-1,550 ms; 76 ms without the recolour |
| Delete a card | 160-195 ms | 135-155 ms |
| Open the viewer | 157 ms | 136 ms |

Other numbers:

- Twelve 12-megapixel photos (34 MB): nothing on the board for 1.2 s, then all.
- Web start: board up at 0.37 s here, 3.7 s with the processor slowed 4x and a
  9 Mbit/s line. The app's own start-up blocks the page about 1 s in that case.
- Windows app: window visible at 0.77-0.80 s, board ready at 0.85-0.88 s. The
  first start with a new profile took 1.5 s.
- Typing in a note with 500 cards on the board: no key slower than 16 ms.
  Nothing to do.
- Idle: close to nothing runs. Nothing to do.

**How far to trust this.** The numbers come from generated boards, not from a real
one, and some runs shared the machine with others, so read them as sizes and not
to the millisecond. **Android was not measured:** no phone was connected. An
early run on 2,000 cards gave multi-second actions, but it overlapped other
runs and is not used here.

## Do first

### 1. Cards stay mounted after you zoom in (`web/assets/js/canvas/items.ts:1165`)

- **What happens:** `syncView()` returns early while the visible area is inside
  the area it last covered. Opening a board covers all of it, and so does every
  zoom out. Zooming in stays inside, so the detach pass never runs. At 100% zoom
  all 501 cards were still there with about 50 needed.
- **Fix:** when the view settles, also run the pass if the covered area is more
  than twice as wide as the one needed now. About two lines.
- **Look:** none at rest. Zooming back out rebuilds cards, 12 a frame at Full, so
  they fill in as they do today when first seen. Check that on a phone, where
  missing cards were a complaint before.
- **Size:** small. **Gain:** the largest here, and it lowers memory too.

### 2. Every card's shadow multiplies the layer work (`web/assets/css/canvas.css:105`)

- **What happens:** each card has a shadow twin in `#item-shadows` with its own
  transform. The browser compares them all each frame when it sorts the page into
  layers. That step took 23 of a 28 ms frame, and 4 ms with shadows off. Balanced
  pays it too.
- **Fix:** `will-change: opacity` on `#item-shadows`, so the twins are sorted
  apart from the cards.
- **Look:** should be none; compare screenshots at all three tiers.
- **Risk:** it took the layer count from 106 to 188. Phones already run out of
  tile memory at 20-30% zoom, so **do not ship it on Android before measuring
  there**. It can go to the web and Windows first.
- **Size:** small.

### 3. The automatic palette reruns when a photo is added (`web/assets/js/ui/picture-palette.ts:63`)

- **What happens:** with Dynamic on, adding, duplicating or deleting a photo can
  change which newest photos are sampled. New colours then fade in for 0.7 s, and
  every frame of the fade restyles the whole page. Several readers also force a
  full restyle each while the colours are being written.
- **Fix:** compare the set of different photos, so a duplicate changes nothing;
  read the tokens once, after all writes. If that is not enough, change colours
  with the crossfade the dark switch uses, which looks different halfway and so
  needs a yes.
- **Look:** none for the first part, except that a duplicated photo no longer
  counts twice.
- **Size:** small for the first part.

## Do next

| # | What the user feels | Where | Fix | Size |
| --- | --- | --- | --- | --- |
| 4 | Dropped photos appear only when all are ready | `import/drop.ts:755`, `optimize/picture.ts:55` | Decode each photo once; show each card when it is ready, still one undo step | M |
| 5 | Apps: a big board opens late, since the whole file is read twice first | `storage/mbrd.ts:996`, `storage/zip.ts:777` | Drop the checksum where the hash follows at once. Checking after the board shows is a separate decision | S, then M |
| 6 | Every edit rebuilds the whole Timeline strip, open by default on a PC. 52 of the 67 ms of a card move | `ui/timeline-view.ts:419` | Add or remove only the marks that changed | M |
| 7 | Every edit turns the whole board into text twice | `history.ts:92`, `timeline.ts:159` | Pass the ids that were touched | M |
| 8 | The viewer is blank until the full photo has loaded | `ui/viewer.ts:1352` | Show the card's copy first, then the original | S |
| 9 | The board list opens as an empty dimmed screen | `ui/library.ts:206` | Draw the frame at once, fill it in after | M |
| 10 | Moving a 3D model reads and parses its file again | `canvas/model.ts:513` | Record the picture's size when it loads | S |
| 11 | Dragging restacks the whole board and redraws every line per frame | `canvas/items.ts:410`, `canvas/web.ts:499` | Skip both for cards that did not move | M |
| 12 | A drop reroutes every line in one go | `canvas/web.ts:508` | Only lines near the moved card, in slices | M |
| 13 | Each autosave reads the whole history again | `timeline.ts:1379` | Remember the hashes per step | M |
| 14 | Web: switching boards packs and unpacks both whole | `storage/storage.ts:1360` | Read slices of the stored file, as the apps do | M |
| 15 | Carried cards are laid out each frame | `canvas/items.ts:1815` | Move them by transform, settle at the drop | M |
| 16 | Select all builds handles for every card | `canvas/items.ts:2071` | Build none at zooms where they are hidden | S |

Items 4 to 16 are read from the code and survived the refuting pass. Of these,
only the waits in 4, 6 and 16 were measured, and none of the fixes were, apart
from a rough 25% off Select all for 16.

**Small ones worth taking along:** the marquee announces a selection that did not
change (`canvas/input.ts:1328`); the closed settings panel repaints
(`ui/sidebar.ts:172`); every pause redraws all lines (`canvas/web.ts:637`, and
`refreshBlocked()` must then run from `build()`); the card count is rewritten on
each drag frame (`ui/hud.ts:282`); a drop places every card twice
(`layout.ts:1051`); the Windows app has no compiled-code cache
(`desktop/protocol.ts:40`); a web pan alone saves the whole board
(`storage/session.ts:617`).

## Not worth it now

- **Splitting the 1.49 MB script.** Only the first visit pays the download, the
  board is up in 0.37 s on a PC, and it complicates the service worker.
- **Joining the 26 stylesheets.** About 190 KB less on a first visit only, against
  changes to `SHELL`, `404.html` and the order tests.
- **The grain, wallpaper and card animations.** Each toggled on its own, none
  moved the numbers enough to argue about the look.
- **The two `:root:has(#sidebar.is-open)` rules.** The skeptic found no cost.
- **The live grid at Full on phones** (`canvas/grid.ts:165`) is a decision already
  taken; measure again after fix 1 before reopening it.

## Before calling it done

1. Fixes 1 and 2 on the Nothing Phone (4a) and the S22+: missed frames and
   missing tiles, fresh installs taken in turns.
2. One real, big board of the maintainer's, with `#bench` before and after.
3. A guard for fix 1: a test that zooming in lets the off-screen cards go.

Not read by anyone: most file readers under `import/`, `mesh/`, the video and
waveform cards, `ui/clean/`, the drawer, and most of the Java. The scripts and raw
results are in `%TEMP%\mbrd-perf-audit` and may be wiped.

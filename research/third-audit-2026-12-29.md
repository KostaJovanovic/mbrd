# Third audit and the fixes, 29 December 2026

**Status: built, not pushed.** Two rounds: the bugs of `slop-audit-2026-12-29.md` (v1.0.42),
then what ten new readers found (the commit after it). One line per ID is in the logs below.

## Left, needs a decision or a look

- **Memory on a phone**: a 391 MB asset takes the page to about 1 GB as its board opens. The check
  of its name reads it whole and `crypto.subtle` copies that. Hashing it in slices with the app's
  own SHA-256 would keep it flat, at 52 MB/s against 856 on a Galaxy S10: about 7 s more.

## Settled on 30 December

- **A9-3**: a board in the boards folder keeps its copies under its file name, not its whole path.
  `settleBackups()` (`desktop/backups.mts`) renames the old ones once. Not found again: old copies
  of a folder that moved before this and has had new copies made since.
- **A9-8, A9-9**: the installer refuses a folder with boards in it, and updates a portable folder
  whatever its name. Run with the real installer on a hidden desktop.
- **D17**: only the words changed. A HEIC or RAW behind a picture is not an original Optimize kept,
  and the answer and the tool now say so.

## Settled the same day, after the maintainer's answers

- **A4-5**: the sync rows are kept per Google account (`noteAccount()`, `storage/cloud/sync.ts`).
- **A6-13**: YouTube and Spotify are in the now-playing bar, with pause and a seek line
  (`canvas/embed-player.ts`), and play on out of view. Two older faults went with it: the first
  press on the Feed lost the player as its title came in, and YouTube never played in the
  desktop app (error 153: `app://` sends no Referer).
- **N8, second half**: a step is the AI's only when its own code made it (`byAi()`, `claimLast()`).
- **C6**: an older mbrd opens a new file with its Timeline, optimised pictures and audio included.

## Not checked

The phone was checked on 2026-12-30 (Galaxy S10, "mbrd TEST"): a link shared in becomes a card, a
note being typed is kept when Android kills the app, YouTube and Spotify play from the bar, and a
391 MB video goes in, saves and plays. Two faults found there are fixed: the bar could start
faded out, and a bad link from another app closed mbrd. Opening that board takes the page to
about 1 GB until its memory is cleaned (310 MB after).

No real Drive (two accounts were switched against a pretend one), no camera raw files. The styles were checked
by script, not read. The browser suite passes in WebKit on Windows but for the tests that need
AVIF, `OffscreenCanvas` or `ImageDecoder`, which that build has not got.

Two desktop smoke tests fail now and then: the menu one (on `4d53f3df` as well) and the card
dragged out as a file (4 of 28 runs, none of 15 on `4d53f3df`). The second's cause is not known.


## Round one, fixer A

### Fixer A

"Fails without" = the same test was run against the code of HEAD and failed. "Edge" = headless, my own bundle.

U1 | fixed: several lines pasted into a screenplay are read as Fountain, in the place they land (new pasteFountain) | ui/editor/fountain.ts, ui/editor/view.ts | tests/editor-fountain.test.js | Node (the function is new, so the test cannot run without it); the real clipboard not tried
U2 | fixed: Escape taken at keydown in Edit picture and the cut-out editor, `cancel` kept for Back | ui/darkroom.ts, ui/cut-editor.ts | tests-browser/imports.spec.js, fails without | Edge, Edit picture; the cut-out editor only read
U3 | fixed: an edited item keeps its own spaces, a new one takes its neighbours' | ui/editor/markdown.ts, model.ts | tests/editor-model.test.js, fails without | Node
U4 | fixed: a fence under an item is its own raw block; a heading, quote or rule straight under an item is no longer swallowed either | ui/editor/markdown.ts | tests/editor-model.test.js, fails without | Node
U5 | fixed: part of one block copies as its words | ui/editor/model.ts, view.ts | tests/editor-model.test.js, fails without | Node
U6 | fixed | ui/feed.ts | none in the suite | Edge: tile kept the new words before, shows the old ones now
U7 | fixed: ins, moveTo, sdt, smartTag | ui/documents.ts | none in the suite | Edge, made-up .docx
U8 | fixed: "The rest of this table is too large to show here." | ui/documents.ts | tests/documents.test.js, fails without | Node, Edge
U9 | fixed | ui/board-actions.ts | none | read
U10 | fixed | ui/color-picker.ts | none | read
U11 | fixed: 40 cards kept, not 400 | ui/capture.ts | none | read, memory not measured
U12 | fixed | ui/editor/fountain.ts | tests/editor-fountain.test.js, fails without | Node
U13 | fixed: 64 characters each side of the caret | ui/editor/view.ts | none | read
U14 | fixed: one run after another | ui/fonts.ts | none | read
U15 | fixed | ui/documents.ts | none in the suite | Edge, made-up .docx, .odt, .pptx
U17 | fixed | ui/feed.ts | none | read
U18 | fixed, `emptyDoc` left (a test uses it) | capture, collage, colour-vision, cutout-box, dialog, inventory, editor/model | none | typecheck
V18 | fixed | ui/web-update.ts | tests/web-update.test.js (new), fails without | Node
V19 | fixed: renaming a tagged song is an undo step; the playing bar and the Feed follow | ui/playlist.ts, ui/nowplaying.ts | none | read
V20 | fixed | ui/playlist.ts | none | read
V21 | fixed in open(), so the desktop menu's Find is held too | ui/search.ts | none in the suite | Edge
V23a | fixed | ui/tour-edit.ts | tests-browser/menus.spec.js, fails without | Edge
V24 | fixed | ui/tour.ts | none | read
V25 | fixed: a note whose board was swapped while it was encoded is offered with "Add it here", not dropped | ui/voice-note.ts | none | read
V26 | fixed | ui/markdown.ts | tests/markdown.test.js, fails without | Node
V27 | fixed | ui/markdown.ts | tests/markdown.test.js, fails without | Node
V28 | fixed: a failed save says so and offers "Copy its text"; a file that cannot be read says so | ui/viewer.ts | none | read
V30 | true. Bounded, not ended: 200 KB of `*a ` 21.8 -> 3.2 s, of `![a](` 39.7 -> 2.3 s | ui/markdown.ts | none | timed in Node
N17 | fixed | ui/pigments.ts | none | typecheck
T3, T4, T5, T6 | trimmed | tests/settings-panel, wallpaper, teardown, appearance | - | pass

## Round one, fixer B

### Fixer B

`ID | fixed / not true / left, why | files | test | how it was checked`

D1 | fixed: a .md nobody edited is skipped on reading, board.json's words and style stand | storage/mbrd.ts, mbrd-format.md | mbrd.test.js, 2 new for 4 old ones that asserted the added "# " | the old tests passed on the old answer, so the new ones fail on it
C5 | fixed: an unrecorded change of place reaches a past board only where the card still stood at the old place, all of it or nothing (also in the step that added the card, which the verdict did not name). Format unchanged | timeline.ts | timeline-drift.test.js, 2 new, first one seen failing | Node
N1 | fixed | storage/session.ts | session-file.test.js, new, seen failing | Node
C1 | fixed: after a trip only cards whose place changed are asked again what they are stuck to and fenced by, not on Mobile | timeline.ts, layout.ts | state-sticky.test.js, 2 new, seen failing | Node
C4 | fixed: Undo and Redo stand down on a history that does not match, and it is saved as `foreign` so a reopen does not make it good. NARROWER than the verdict: only when the board has a card the steps never saw. Written for every stale board it would lock old boards with an optimised picture for good (today one save heals them) | timeline.ts, state.ts, mbrd-format.md | timeline.test.js, 2 new, seen failing | Node
C6 | fixed: the signature leaves out peaks, was, wasCover; the old one is accepted too. An older build opening a new file with audio peaks shows its Timeline locked until it saves | timeline.ts, mbrd-format.md | timeline.test.js, 3 new, seen failing | Node, through pack and unpack
D10 | fixed: four at a time, over 16 MB digested one at a time; one failure stops the rest | storage/cloud/sync.ts | sync.test.js, new | Node
N5, N13 | fixed (N13: mimeFor is imported from assets.ts) | storage/cloud/sync.ts, storage/mbrd.ts, storage/transfer.ts | - | typecheck
D6 | fixed: a dropped file is held as its bytes until the board is saved. Web: then read from the browser's store. Apps: then the file on the disk again, and if it has gone, its bytes are read back from the board's own file when a pack or an upload needs them. No room for the copy: the file itself, as before. Files the shell hands over are bytes already and are not copied | storage/assets.ts, session.ts, storage.ts, mbrd.ts, cloud/sync.ts, bytes.ts, platform/electron.ts (one line) | assets, session, board-swap (deleted before and after the save), 3 new, the last two seen failing | Node and headless Edge (own bundle, real profile): 205 MB .mp4, private memory without the GPU process. Browser process 55-62 MB before; while held 269 MB (old build: 62); after the save 58-60 (old: 58). Highest total 697-739 MB against 604-625. Then file deleted + New: old build keeps the board (refused), new one opens an empty board. NOT on a phone, none connected. A card of the apps already saved can still draw blank once its file is deleted, until a reopen or a save that needs the bytes
C3 | fixed | trash.ts | trash-purge.test.js, new, seen failing | Node
D3 | fixed: a tab files over a row only when no other tab filed that board since and the slot is not another tab's with that board. Untouched: nothing filed. Edited: filed as a board of its own, with the words takeSlot already uses | storage/storage.ts, session.ts | two-tabs.test.js, 2 new, seen failing | Node
D4 | fixed | storage/library.ts | library.test.js, new, seen failing | Node
D14 | fixed: a board (or level) opened during the run ends it before the rewrite, and before each still and thumbnail; toast "Optimize stopped, because another board was opened" | optimize/optimize.ts, optimize/ui.ts | optimize-empty.test.js, new | Node
D15 | fixed: the animation bit | optimize/picture.ts | picture.test.js | Node
D17 | fixed for the first half (the history is rewritten and the bytes freed). Left: "no originals" for a HEIC or RAW behind a picture, a wider delete nobody asked for | optimize/ui.ts | optimize-dialog.test.js, new | Node
D20 | done: the four removal tests run runOptimize() | - | optimize-empty.test.js | Node
D21 | done: fill.ts and optimize.ts use lanes() | import/fill.ts, optimize/optimize.ts | held-photos, optimize-empty | Node
D8 = N7 | fixed: forgotten at the first match and at the next press in the window. A drop back with no press between is still taken for the drag, once | import/outside.ts, import/drop.ts | desktop-outside.test.js | Node, not in the app
D2 | fixed: the reader takes the last end record whose directory ends right at it, and only with none the old search. Reading only, nothing written differently | storage/zip.ts | zip-append.test.js, new, seen failing with the old search | Node, cut at every 7th byte
D5 | fixed: board.json goes to Drive, and is filed as the shared copy, without was and wasCover, in inner boards too; combine() does not count them as an edit. A board pushed by an older version keeps the names until its device sends it again | storage/storage.ts, mbrd.ts, combine.ts | cloud-board, combine, 2 new, seen failing | Node, no real Drive
D7 | fixed: heal() marks the board as changed, so the found bytes are written | import/drop.ts | replace-file, seen failing | Node
D9 | fixed: a folder inside a drop is asked about at its whole size and counts in the budget; one unreadable file is named in "Which?" and the rest of the folder comes in. The 60 MB "Large file" notice still looks at loose files only | import/drop.ts | drop-cap, 2 new, seen failing | Node
D11 | fixed: New board keeps the cut-outs of the other boards; "Clear everything" still clears them, and the cache has its own size limit | storage/session.ts | none (one line gone) | reading
D12 | fixed: names first, then page one alone; all pages only when page one is a spacer | import/packages.ts | packages, seen failing | Node
D13 | fixed for ZIP: a folder card unpacks only what is under it. TAR was cheap already; gz, 7z and RAR still unpack whole | import/archive.ts, unpack.ts | archive, seen failing | Node
D16 | fixed: a Draco or meshopt model says it is compressed | mesh.ts | mesh, seen failing | Node
D18 | fixed: each effect's colour is worked out once | mesh/collada.ts | mesh-limits, seen failing (3.8 s, now under 0.1 s) | Node
D19 | fixed: only the degree + 1 rows that matter | mesh/brep.ts | mesh-limits, seen failing | Node
D22 | fixed, both halves. FBX was true: a shape shared by several models was drawn once. Copies count in the same size limit | mesh.ts, mesh/fbx.ts | mesh, mesh-formats, seen failing | Node
N4 | fixed another way: the row remembers when its file was written (`written`), so the old date stays, which a test already asked for | storage/library.ts, storage.ts | transfer, seen failing | Node with a pretend disk
N6 | fixed: the TV's time is left out of the print, in inner boards too | storage/transfer.ts | transfer, seen failing | Node
N10 | fixed: shellWords() in util.ts, used by both | util.ts, storage/storage.ts, platform/electron.ts (small edit outside my files) | none | typecheck, platform and oauth tests

## Round one, fixer C

C9 | fixed | canvas/notes.ts | tests-browser/board.spec.js "a cancelled note edit..." (fails without the fix) | headless Edge, own bundle
S1 | fixed (empty and over-2-GB files are left out before the batch is cut, no `later`; a locked file is still waited for) | desktop/watched.ts, watched-list.mts | tests/desktop-outside.test.js | Node
S7 | fixed | desktop/outside.ts, atomic.mts | tests/desktop-outside.test.js | Node
S4 = V1 | fixed (`shown` beside `path`; `document` was dropped, `shown` does its job) | desktop/main.ts | tests/desktop-main.test.js runs the real functions | Node, typecheck; desktop app not started
S8 | fixed (dead /patch code gone) | desktop/main.ts, mcp-link.ts | tests/desktop-main.test.js | typecheck; desktop app not started
S5, V2, V5, V11 | fixed (V5: other windows flushed at the first store:clear, before the wipe) | desktop/main.ts | desktop-main.test.js for V5 | typecheck; desktop app not started
N2 | fixed: approve() before "Keep all boards in Drive" goes on; the other changes of the same call stand | ui/mcp.ts | tests/mcp.test.js (fails without) | Node
N3 | fixed: a board with no file "is deleted for good" | ui/mcp.ts | - | read
N8 | fixed: "It takes back N steps." second half (own steps) left, as the note says | ui/mcp.ts | tests/mcp.test.js (fails without) | Node
V15 | fixed, update_cards too | ui/mcp-cards.ts | - | typecheck
V17 | fixed: the question closes after 5 minutes or on a cancel | ui/mcp.ts | - | typecheck, not run in a browser
S6 | fixed | desktop/mcp-server.ts | - | typecheck
N9 | fixed: plural() in util.ts | util.ts, ui/mcp.ts, ui/mcp-cards.ts, storage/storage.ts (one import, one line gone) | - | typecheck
N15 | fixed | ui/mcp-cards.ts | - | typecheck
S2, S3 | fixed | desktop/mcp-link.ts, mcp-server.ts | tests/mcp.test.js (S2 fails without) | Node with a stand-in for Electron
V13 | fixed: trusted for this run while it opens, kept for later runs only once it opened | desktop/mcp-link.ts | - | typecheck
V22 | fixed; the panel also repaints a focused tick, and a focused slider that is not held | canvas/input.ts, ui/panel.ts (one line) | tests-browser/settings.spec.js | headless Edge, own bundle
C12 | fixed: settled, the photos are always looked at again | canvas/hires.ts | - | typecheck; see the browser run at the end
C10 | fixed (by id; also the playlist menu, one line in ui/playlist.ts) | canvas/playlist-queue.ts | tests/playback.test.js (fails without) | Node
C11 | fixed | canvas/playlist-queue.ts | tests/playback.test.js (fails without) | Node
C2 | fixed, swapItem() too | state.ts, trash.ts (one line each) | tests/combine.test.js (fails without) | Node
C8 | fixed: a cancel lands the move and drops into no board | canvas/input.ts | - | typecheck
C15 | fixed | commands/item-meta.ts | - | typecheck
C16 | fixed | commands/boards.ts | - | typecheck
V4 | fixed (hash of what was sent) | desktop/outside.ts | - | typecheck; desktop app not started
V6, V7 | fixed, Android's leftover too | desktop/backups.mts, MbrdBackups.java | tests/desktop-backups.test.js | Node; Java not tried on a phone
V9 | fixed, TIFF only | desktop/native/decode.ts | - | sharp in Node: 40x20 at orientation 6 comes out 20x40
V10 | fixed | desktop/native/ffmpeg.ts | - | bundled ffmpeg: 641x361 failed before, passes now
S9, S10 = V12 | fixed | desktop/boards.ts | - | typecheck; desktop app not started
V29 | removed (pickImport, both shells); V8 goes with it | desktop/files.ts, main.ts, preload.ts, platform/*, mobile/bridge/*, MbrdFiles.java | platform, desktop-trust | typechecks; Java not tried on a phone
S11 | fixed | desktop/scripts/version.mjs, portable.mjs, release.yml | - | read; workflow not run
S12 | fixed | desktop/recent-list.mts, recent.ts | tests/desktop-recent.test.js | Node
S14 | fixed (comments) | desktop/test/smoke.spec.ts, MbrdWidget.java | - | read
S15 | fixed, dead lines only | save.bat | - | read twice, not run
S17 | fixed (comment) | css/mobile.css | - | read
V14 | true, fixed: the day's check runs with an update waiting, and a newer one takes its place | MbrdUpdate.java | - | not tried on a phone
N12 | fixed, `date: dateOrder` only | arrange/arrangements.ts | - | typecheck
N14 | fixed | main.ts | - | typecheck
N16 | fixed (11 exports) | tv.ts, transfer.ts, wallpaper-tray.ts, arrangements.ts, pigments.ts, geometry.ts, clipboard.ts, board-model.ts, mcp-cards.ts | - | typecheck
T1, T2, T7 | done | tests/get-app, version, nudge-scope | - | Node

All the Java compiles (gradle offline, JDK 21). tests/platform.test.js: two expected texts lost their "# ", because of D1 (fixer B). tests/mobile-shell.test.js: the importDone() test went with V29.
Browser suite, headless Edge: 80 of 85 pass. Alt-drag (flaky), site-page (2) and wallpaper.spec.js:103 fail on the code of HEAD too; the right-drag-on-a-model test failed once and passed alone.

## Round two, fixer A

### Fixer A, round two

### Review of desktop, mobile, canvas, platform, commands, main.ts, ui/mcp*, ui/watched

R1 | a link the shell refuses still fires did-start-navigation, so `loaded` stayed false and files opened from the system were never delivered again; fixed | desktop/main.ts | tests/desktop-main.test.js (text) | the event order seen in the real Electron, hidden window; the app itself not started
R2 | a window that left board X, then reloads while another window has X, claimed X again: the other could not rename or bin its own board; fixed | desktop/main.ts | tests/desktop-main.test.js (text) | read
The rest of that part read and found right. Not run: Java, the desktop app.

### Findings

A6-1, A6-2, A6-3, A6-4, A6-5 | fixed at the root: an edited block now keeps every line whose words did not change byte for byte, and its indent, marker, box, fence line, heading underline and stray \r; the result is read back before it is used, else the old plain spelling is written. Blank lines are no longer added round an edited block. Addresses and tags are not escaped inside | ui/editor/markdown.ts, model.ts (`was` on a block, in memory only) | tests/editor-model.test.js, 5 tests fail without | Node, and one word changed in 17,096 blocks of 545 real .md files: every other line the same in all but 1 (a three-line underlined heading), the edited line re-spelt (`*a*` to `_a_`) in 17
A6-5 also | found on the way: a mixed-line-ending list lost its \r even with no edit; fixed | ui/editor/markdown.ts | same | same
A6-6 | fixed, for copy, cut, heading, list and screenplay element too | ui/editor/model.ts, fountain.ts | tests/editor-model.test.js, fails without | Node
A6-7 | fixed | ui/editor/view.ts | - | see browser run
A6-8 | fixed | ui/editor/view.ts | - | read; no such keyboard
A6-9 | fixed | ui/editor/model.ts (CAPS moved there) | tests/editor-fountain.test.js, fails without | Node
A6-7 | checked | - | - | Edge: "cat" to "cats" twice gives "one cats, two cats"; a triple click and typing leaves the heading below
A6-10 | fixed: the last box still up keeps the strips, and their place in the page is noted once | ui/dialog.ts | tests-browser/wallpaper.spec.js, fails without | Edge
A6-11 | fixed, for .odt tables too | ui/documents.ts | - | Edge, a made-up .ods
A6-12 = A3-6 | fixed, by id | ui/board-actions.ts | tests/reset-size.test.js (new), fails without | Node
A6-13 | left: a choice for the maintainer | - | - | -
A7-7, A7-8, A7-9 | fixed; the card's own menu button opened a menu without the keyboard too | ui/library.ts | tests-browser/menus.spec.js, fails without | Edge
A7-10 | fixed. The Tab trap was open anyway: an icon's <use href> was counted as its last stop | ui/library.ts | same | Edge
A7-11 | fixed | ui/latex.ts | tests/latex.test.js, runs out of memory without | Node
A7-12 | fixed | ui/feed.ts | - | read
A8-1 | fixed | ui/picture-palette.ts | tests-browser/settings.spec.js, fails without | Edge
A8-2 | fixed | ui/wallpaper-editor.ts | tests-browser/wallpaper.spec.js, fails without | Edge
A8-3 | fixed | ui/wallpaper-picker.ts | - | read
A8-4 | fixed | ui/sticker-window.ts | tests-browser/menus.spec.js, fails without | Edge
A8-6, A8-8 | fixed | ui/search.ts, tour-edit.ts | tests-browser/menus.spec.js, fail without | Edge
A8-7 | fixed | ui/search.ts | - | read
A8-9 | fixed: what a rolled fence hides is left out of exports and thumbnails, and the fence is its bar | ui/snapshot.ts | - | Edge, the thumbnail before and after looked at
A10-6 | fixed | tests-browser/wallpaper.spec.js | passes | Edge
A10-8 | fixed | web/index.html (404.html and collage.html made again by gen-shell) | - | read

### The older browser failures

wallpaper.spec.js:103 = "cut-outs become wallpapers" (one test) | a real fault: a built-in wallpaper chosen while the editor is still up laid out a wallpaper of no pictures and threw | ui/wallpaper.ts | tests-browser/wallpaper.spec.js, fails without | Edge
site-page patch, privacy | a real fault on a slow connection: "Back" or Escape before the page's fonts were in was not heard, and Back opened the board inside the frame | ui/site-page.ts | tests-browser/site-page.spec.js, fails without | Edge, and round one's slow server
touch "one finger on empty board pans" | the test only: today's hint cards have buttons where the finger lands | tests-browser/touch.touch.spec.js | passes | Edge
Found on the way | the small picture of a wallpaper of one's own gave each picture the place of another (a list turned round in place) | ui/wallpaper-picker.ts | - | read

## Round two, fixer B

### Fixer B, round two

`ID | fixed / not true / left, why | files | test | how it was checked`

Review of round one, ui/ | the fixes do what they say; a fault found is a line of its own below | - | - | read with the code round it
Locked Timeline (`foreign`) | all well: Delete timeline stays in the menu, new steps after it are saved and work after a reopen, and Ctrl+Z on this session's work still works | - | timeline.test.js, new, passed at once | Node
A4-1 | fixed: only boards named in the question go, so none when nothing was asked. Same for a second tab's board filed as a copy, which took one board more than was asked | storage/storage.ts, library.ts | library-switch, library, 2 new, seen failing | Node
A4-2, A1-5 | fixed: tour, playlist order, and a named, folded or deleted step count as changes (new bus event `timeline`) | session.ts, storage.ts, timeline.ts, state.ts, board-store.ts | session.test.js, new, seen failing | Node
A1-1 | fixed: a board inside stays in the file while the history names its card. FILE: `boards/` can hold a board no card opens now, until the step or the Timeline goes. An emptied bin still drops its boards: the history then names the card without its board | board-tree.ts, trash.ts | board-tree.test.js, 2 new, 1 changed (it asserted the loss), seen failing | Node
A4-4 | fixed: a tab does not send a board that another tab has in the browser's slot or has filed since. Sync now there says so | storage/storage.ts | cloud-board.test.js, new, fails without | Node, no real Drive, no two real tabs
A4-3 | fixed, and the same for a board that becomes a file: its old copy goes only once the list is written | storage/library.ts | library.test.js, new, seen failing | Node
A1-2 | fixed | history.ts | state-history.test.js, new, seen failing | Node
A1-3 | fixed: a rule remembers its layout; in the other one its step cannot be edited and is laid as it was. Two rules in two layouts no longer fold into one step | timeline.ts | timeline.test.js, new, seen failing | Node
A1-4 | fixed. Left: a rename done inside the board before is still what going past that step shows | state.ts | board-tree.test.js, new, seen failing | Node
A1-7 | fixed: such a copy starts with no history | board-tree.ts | board-tree.test.js, new, seen failing | Node
A8-5 | fixed: words being typed in a document or a note go down before the board is filed (setFlushEdits(), one line in main.ts) | storage/storage.ts, main.ts | library-flow.test.js, new, fails without | Node; the viewer itself not run
A1-6 | fixed: the darkroom's own asOneStep() is gone, the shared one is used | ui/darkroom.ts | none of its own | headless Edge: flip and brightness are one step, one undo takes both back
A3-5 | fixed: a .ts or .mts with no zero byte in its first 4 KB is text, by drop, Replace and canvas. Optimize leaves a text card's file alone. A UTF-16 .ts still comes in as video | import/containers.ts, drop.ts, canvas-file.ts, optimize/optimize.ts | replace-file.test.js, new, seen failing | Node
A5-1 | fixed: files in dropped folders are found by their vault path, and what no canvas took is imported as usual. A canvas inside a dropped subfolder still stays in that folder's card | import/drop.ts, canvas-file.ts | replace-file.test.js, new, seen failing | Node
A5-3 | fixed | import/preview.ts | preview.test.js, new, fails without | Node; no camera file
A5-4 | fixed: one job at a time in the worker, so the clock is each decode's own | import/worker-jobs.ts | decoder-timeout.test.js, new, fails without | Node
A5-2 | fixed: the extension is added when the name says no kind of file | import/canvas-file.ts | replace-file.test.js, new, seen failing | Node; not opened in Obsidian
A5-5 | fixed in both readers | import/slide.ts, page-one.ts | none, needs a DOMParser | headless Edge, a .docx with a 60000 x 60000 PNG: never decoded, the small one beside it is. The deck by reading only
A5-6 | fixed | import/page-one.ts | none, needs a DOMParser | headless Edge: a text box written twice is drawn once
A5-7 | fixed: placed once, alone or under a trim | mesh/iges.ts | mesh-formats.test.js, new, fails without | Node
A5-8 | fixed: the oversized cover and its tags are carried; Ogg, Opus, WAV (ID3 or INFO) and AIFF (ID3) are read. The playlist uses the same readers, so such files show their tags and cover there too. Left: AIFF's own NAME and AUTH chunks | import/artwork.ts, optimize/optimize.ts | artwork.test.js, 2 new, one fails without | Node; a whole Optimize run not done
A4-5 | left: rows on disk hold no account, so an old one cannot be told apart. Needs the account (Drive's about.get permissionId) written in each row, a choice for rows without one, and a look at whether real Drive answers a foreign folder with an empty list or a 404 | - | - | read
optimize/media.ts odd size | not true: that filter feeds JPEG and PNG, which take odd sizes. The app's ffmpeg wrote a 641x361 frame with it | - | - | ran
A10-3 | done, the shelf's turn too | - | cloud-board.test.js | fails with either lock taken out
A10-5 | done: 10 s limit, and the gate is let go of | - | cloud-board.test.js | with the queue taken out it fails at once and does not hang

## Round two, fixer C

### Fixer C, round two

`ID | fixed / not true / left, why | files | test | how it was checked`

### Review of storage, import, optimize, mesh and the top-level modules

R1 | the board file was changed by another program AND a dropped file was deleted since the last save: the bytes were only looked for after the app had let go of the old file, so the board could not be saved again; fixed, looked for first | storage/storage.ts | board-swap.test.js, seen failing | Node
Read hardest and found right: the Timeline fingerprint and `foreign`, letGo() / mendAssets(), otherTabFiled(), findEOCD(), sweepLibrary() in turn, the cloud's four at a time, the archive prefix, the mesh changes.

### Findings

A9-1 | fixed: main asks 'This board could not be saved / Your latest changes will be lost' (Keep it open, Close anyway) only when the page answers that its last changes are nowhere; a crashed or silent page still closes. Not asked on a phone, which only pauses | desktop/main.ts, preload.ts, web main.ts, storage/storage.ts (saveBeforeLeaving), platform/electron.ts, platform.ts, mobile/bridge/lifecycle.ts (type) | board-swap.test.js, desktop-main.test.js (runs the close with pretend windows) | Node
Alt-drag copy test | a real fault of the app: a card flying off after a delete (the hint cards, on the first card put down) kept live buttons, which took the press meant for the card under it. Fixed: the leaving copy is inert | canvas/exit-anim.ts | tests-browser gestures, the test there | headless Edge: 24 of 24, before 0 to 4 of 6
A2-1 | fixed: the copy is folded only with the move the release really recorded | canvas/input.ts | tests-browser/gestures.spec.js, new, seen failing on the last commit's bundle (6 of 6) | headless Edge, Firefox
A9-6 | fixed: a link alone, or one line up to 120 letters and then a link (its words are the card's name), is a link card; anything else is a text card with every word | mobile/bridge/shared-text.ts (new, so Node can run it), lifecycle.ts | mobile-bridge.test.js, new | Node, not on a phone
A9-7 | left, cannot happen: no page in the app makes a download link on a phone, every export goes through files.write, which says its errors | - | - | searched `download` in web/assets/js and the html
A7-5 | fixed: go_to_step refuses a history that does not match the board | ui/mcp.ts | mcp.test.js, new, fails without | Node
A7-2 | fixed: the count is trash.ts's own (riders, not keepsakes or furniture) | trash.ts (lostToMakeRoom), state.ts (export), ui/mcp.ts | mcp.test.js, fails without | Node
A7-3 | fixed: the run is ended after every AI edit | ui/mcp.ts, state.ts (export) | mcp.test.js, new, fails without | Node
A7-4 | fixed: asOneStep() takes a list of the commands made, and folds only those with nothing of anybody else's above them. NOT fixed: a step the person makes while a call runs still counts as the AI's (N8's second half, left in round one too) | history.ts, ui/mcp-cards.ts | mcp.test.js | Node
A7-6 | fixed, by id and by path: the tool says the board is open in another window | ui/mcp.ts | none | reading
A10-2 | done: all nine questions, each asked and answered no, nothing changed; a new question with no case fails the count | - | mcp.test.js | Node, with every approve() taken out it fails
A3-2 | fixed: put in the background, the words go into the note and the editor stays; at the end that save is taken back first, so Save is one step and Cancel still cancels. A tab or window that really goes closes it as before. If the phone kills the app, a long note may be drawn a line short until it is opened | canvas/notes.ts, main.ts, platform/platform.ts, electron.ts, mobile/bridge/lifecycle.ts | tests-browser/board.spec.js, new, fails on the last commit | headless Edge, not on a phone
A2-5 | fixed: a selected card gets its outline as it is put on the board | canvas/items.ts | tests-browser/board.spec.js, new, fails on the last commit (18 outlines for 60 cards) | headless Edge
A2-6, A3-7 | fixed: a card being typed in keeps its words and its name field through a change, and is drawn again when the typing ends | canvas/items.ts, notes.ts | tests-browser/board.spec.js, 2, fail on the last commit | headless Edge
A2-2 | fixed | canvas/input.ts | none | reading
A2-3 | fixed | canvas/input.ts | none | reading
A2-4 | fixed: a lift is heard on the window | canvas/model.ts | none of its own | reading; the browser tests that turn and slide a model still pass
A2-7 | fixed (comment) | canvas/input.ts | - | -
A3-1 | fixed: waits for the file; Cancel says nothing, a failed write says so | commands/file.ts | none | reading, typecheck
A3-3 | fixed | canvas/pen.ts | none | reading
A3-4 | fixed | media/transport.ts, canvas/video.ts | none | reading
A10-1 | fixed: over the cleaning game the menu may only open or make a board, save, look after the window and check for updates | main.ts | none, main.ts cannot be loaded in Node | reading
A7-13 | fixed: a change that comes while the question is open is asked about again after it | ui/outside.ts | desktop-outside.test.js, new, fails without | Node
A9-2 | nothing to do: the last commit already gives a backup the time it was made | - | - | reading desktop/files.ts
A9-4 | fixed | server.bat | none | reading, not run
A9-5 | fixed: an unknown action is an error and exit 1 | save.bat | none | a copy with git and build taken out: a typo stops, every real action goes where it did
A10-4 | no code moved: the real boards.ts and files.ts run in a test with a stand-in for Electron | - | tests/desktop-boards.test.js, new | Node
A10-7 | fixed: streams are counted as writes too | - | desktop-atomic.test.js | Node
A9-3, A9-8, A9-9 | left, as told | - | - | -
Touch test 'one finger on empty board pans' | fails on the last commit's bundle too, cause not looked for | - | tests-browser/touch.touch.spec.js | headless Edge
Rounding in a test | fixed: 'a rearranged fence carries its anchored card' compared to the last digit, and the layout is random | - | tests/align-riders.test.js | Node, 8 runs

## Auditor 1: top level of web/assets/js (frozen copy, 64dd2ee0)

Script for the "ran" proofs: `J:\cache\temp\audit3-1\t.mjs <name>` (and `s.mjs`).
None of these is in slop-audit-2026-12-29.md or -25.md.

#### A1-1 | bug, data loss | medium-high | ran (t.mjs lost)
`board-schema.ts` serializeBoard() keeps a child board only if a card on the board or in the bin names it
(`board-tree.ts:123` reachable()). The Timeline's steps are not asked.
A person makes "New board inside", goes in, adds 20 things, comes out, presses Ctrl+Z once. Leaving a board
empties the undo stack, so this steps the Timeline back and takes the board card away. The next autosave writes
the file without the child, and on the web sweeps its pictures. Close, reopen, Redo: the card is back and says
its board is missing; the 20 things are gone. Same after going back on the Timeline past the card.
Proof output: `after one Ctrl+Z: cards 0 boards in file 0` / `reopen + redo: card there true its board null`.
Smallest fix: reachable() also walks the board ids that the timeline's recorded cards name (base and both sides
of every step). Sure of the fault; in the same session Redo still works, the loss needs a close in between.

#### A1-2 | bug | medium | ran (t.mjs asone)
`history.ts:120` asOneStep() lets trim() (200 entries) drop the group's own first commits while it runs.
An AI "change cards" or "connect cards" call with many cards makes more than 200 commits (name, tags, size each);
"one Ctrl+Z" then takes back only the newest 200 and the rest stays. With 150 cards, rename + tag:
`renamed still 50 tagged still 50`. `ui/mcp-cards.ts:425` allows 200 cards, `:534` 500 lines.
Smallest fix: a counter set in asOneStep(); trim() does nothing while it is up, and runs once after the group
is pushed. Sure.

#### A1-3 | bug | medium | ran (t.mjs feed)
`timeline.ts:1080` rebuildFrom() re-runs a rule in whatever layout is on screen. `ui/timeline-view.ts:924`
offers the edit on the Feed too.
Align or arrange cards on the canvas, switch to the Feed, change that step on the Timeline: the rule runs on the
Feed, the step is recorded again from the Feed only, and the canvas loses that alignment (and that of every later
rule step). Proof: canvas x 1000 after the step, 0 after editing it on the Feed.
Smallest fix: declareOp() stores board.layoutMode on the op; stepEditable() (or editEntries) is false in the
other layout, and rebuildFrom() lays such a step as a sealed one. Sure.

#### A1-4 | bug | medium-low | ran (t.mjs name)
`state.ts:1673` enterBoard() loads the child with the card's new name before the history is adopted, so the
rename is never written into the child's Timeline.
Rename a board card, go in (title is right), go back one step on the Timeline and forward again: the title is the
old one, and coming out renames the card back to it.
Proof: `after back and forward Untitled board` / `card name Untitled board`.
Smallest fix: `loadLevel(doc, true)` then `setTitle(named)`, so it is drift that absorbDrift() carries into the
past. Sure.

#### A1-5 | bug | medium-low | ran (s.mjs) + read
`timeline.ts:1133` nameStep() and `:942` trimTimeline() emit only 'history'. The autosave counts changes on
items/geom/item/settings/board/trash/view (`storage/session.ts:698`), and saveDocument() skips a clean board
(`storage/storage.ts:2100`).
Name a step (or fold old ones) and close the app without another edit: the name is gone, the fold is undone.
On the web the board stays "dirty" after an autosave, so markDirty() emits nothing and "Delete timeline" and
"Delete N steps after this point" are not saved either: s.mjs shows those three send only 'history'.
Smallest fix: in session.ts and storage.ts count 'history' as a change (bump saveGen / edits), and
markDirty() in nameStep() and trimTimeline(). Sure from reading; the close was not tried in an app.

#### A1-6 | bug / dup | low-medium | ran (t.mjs dark)
`ui/darkroom.ts:602` has its own asOneStep() that does not seal the run. The crop, adjust, flip changes of one
Apply share a run key with the step before them on the same card (a tag, anchor, or the last Apply), so they
fold into it, and the takeBack() that follows removes that older step from the Timeline.
Tag a photo, then crop and brighten it, Apply: the history reads Add, Edit picture. "Tag" is gone.
Proof: `before apply [Add, Tag]` / `after apply [Add, Edit picture]`.
Smallest fix: delete the local function and use state.ts's asOneStep(label, () => writes.forEach(w => w())).
Sure.

#### A1-7 | bug | low | ran (t.mjs dup)
`board-tree.ts:176` cloneChild() gives boards inside the copy new ids but keeps the copied `timeline` as it was.
Duplicate (or cut and paste) a board card whose board holds another board: the copy's Timeline is stale
(`steps 1 stale true`), so it is locked, and its recorded cards still name the original's inner boards.
Smallest fix: `delete copy.timeline` when any id under it was changed. Sure.

### Coverage
Read in full: state, timeline, history, board-tree, board-model, board-store, board-schema, layout, onboarding,
trash, clipboard, connections, tour-model, merge, combine, fences, sticky, stacking, commands, main, util, mesh,
geometry, web-route, web-graph, tv, consent, errors, crypto, image-header, page, prefs, controls, notify,
style-tile, bytes, layout-settings.
Read in part: color, colour-words, measure, quality (the tail of each).
Not reached: vendor-globals.d.ts. Outside the area only the lines needed: ui/timeline-view, ui/mcp-cards,
ui/darkroom, canvas/ghosts, storage/session, storage/storage.

Checked and dropped: "Move up a level" deleting the parent's whole Timeline (state.ts:1825, the comment says it
is meant); ghost hints kept in the Timeline's starting state (harmless); an undone "Delete this step" losing the
editable rules (session-only by design); nothing run in a browser.

## Auditor 2: canvas a-m and arrange (frozen copy 64dd2ee0)

#### A2-1 | bug | high | ran
web/assets/js/canvas/input.ts foldCopy() (about line 2230) with history.ts takeBack().
Alt+drag a card and press Ctrl+Z while the button is still down (web or the desktop Edit > Undo accelerator).
Ctrl+Z undoes the Duplicate made at the slop. On release commitGeom() records nothing (the copies are gone),
so `moved = lastCommand()` is the step BEFORE the drag, not `made`. `takeBack(moved)` then erases that unrelated
earlier step with no redo. Then `takeBack(made)` fails and returns.
Proof: J:\cache\temp\audit3-2\altundo.mjs (same state.ts calls in the same order): add photo A, add photo B,
Alt-drag A, undo, release: B is gone, redo never brings it back (2 cards before the drag, 1 after).
Smallest fix: in foldCopy(), do nothing when `made` is no longer on the undo stack, e.g. let commitGeom's return
decide: `const moved = commitGeom(...)`; take back `made` only when `moved` is null and `lastCommand() === made`;
fold only when `moved` is non-null. Sure.

#### A2-2 | bug | medium | read
canvas/input.ts keydown, `if (e.code === 'Space' && !spaceDown)` (about line 2532).
With a track loaded, hold Space (habit: Space to pan): playPause() returns true, spaceDown stays false, so every
key repeat toggles again. The music stutters on and off, and the end state is random. togglePlayback()
(canvas/audio.ts:33) has no repeat guard either. Fix: `if (e.repeat) { e.preventDefault(); return; }` before
playPause (only when spaceDown is false). Sure.

#### A2-3 | bug | low | read
canvas/input.ts endPointer(), fenceIfStill. With nothing selected, put finger 1 inside a fence, pinch with
finger 2 (finger 1 barely moves), lift finger 2 then finger 1: the last lift has pointers.size === 1 and the
same pointerId, so the fence gets selected after a zoom. The comment there says a lift that ends a pinch is not a
click. The pointers.size === 2 block clears taps.* and clearOnLift but not fenceIfStill. Fix: add
`fenceIfStill = null` there. Sure from the code.

#### A2-4 | bug | medium-low | read
canvas/model.ts orbit() (about line 700) with canvas/input.ts pointerdown.
A live 3D card (being turned, or not yet photographed). The stage hears pointerdown first and captures; then input.ts
may capture the same pointer to #viewport: as the second finger of a pinch (first finger on bare board), or as a
pen stroke in Draw mode. The stage never gets that pointerup, so the id stays in its `down` map. For touch and pen
the ids are new each time, so the next one-finger or pen drag on the model has down.size 2: it slides the model
(half speed) instead of turning it, and `is-turning` stays on, until the card is rebuilt. A mouse is not affected
(its id is reused). lostpointercapture would not fire (the capture is replaced before it takes effect).
Fix: in orbit(), drop the id from a window-level pointerup/pointercancel (capture phase), removed with the stage.
Fairly sure from the event order; not run in a browser.

#### A2-5 | bug | low | read
canvas/items.ts build() never calls paintRing(), and onChange() runs refreshRings() BEFORE syncView().
A selected card that was culled and is built on the settling frame or later (pinch out brings it back, since a
pinch-out builds nothing until it stops; or past the per-frame build ration after the view has stopped) has
grips and .is-selected but no .item-ring and no corner marks, so it looks unselected although Delete still takes it.
It stays so until the next selection, geometry or view change. Fix: in build(), `if (selection.has(item.id))`
call paintRing(item.id) after the node is appended (or call refreshRings() after syncView in onChange).
Sure of the call order; not seen on screen.

#### A2-6 | bug | low | read
canvas/items.ts rebuild() (about line 1150) has no check for .is-editing.
While a card's caption is being renamed (F2 or the menu), any 'item' event for that card (thumbnail, video poster,
model still or cover landing just after a drop: state.ts 699, 800, 814, 1375) runs fillCaption(label), which
replaces the editable field's children. What was typed is gone and the blur then saves the old name. Fix: skip
fillCaption when the card has .is-editing. Sure of the path; the timing window is small.

#### A2-7 | comment | low | read
canvas/input.ts track(), resize branch (about line 1875): "commit what was done and let go" is followed by
abortGesture(), which puts everything back and records nothing. Fix the comment.

### Coverage
Read in full: canvas audio, chrome-pinch, display, drawing, edge-pan, embed-meta, embed, exit-anim, farlands,
ghosts, gl-frame, grain, grid, ground, hires, input, item-dom, items, links, matte, matte-worker.js,
mobile-frame, model; all of arrange (cascade, columns, fence-room, nudge, arrangements).
canvas/brands.ts: the lookup code (lines 55-94) read; the SVG path data only skimmed.
Not reached: none. No browser, so A2-4 to A2-6 are not seen on screen.

Checked and dropped: pointercancel landing a move (already C8); hires blink (C12); tag filter cost (C7);
key repeat on D and S (guarded); pinchingOut left set after a pinch (viewport._settle clears it);
Escape, second finger and dragOut mid-drag (restore correctly); board switch mid-drag (ids differ, nothing is
recorded); Timeline replay positions on mounted cards ('geom' is sent); middle-drag paste guard.

## Auditor 3 notes: canvas/n-z, commands/, commands.ts

#### A3-1 | bug | medium | read
commands/file.ts:74 `exportPicture` calls `saveBlob(...)` without `await`. In the desktop app (and the
Android bridge, same shape) `files.write` with no path opens a save dialog (platform/electron.ts:286-290)
and throws "Nothing picked" on Cancel. A person picks Export as PDF / SVG / picture: the toast
"Saved a PDF of the board" shows at once, while the dialog is still open, and stays true-sounding
after Cancel or a failed write (the rejection goes unhandled, the `catch` below never sees it).
Fix: `await saveBlob(...)` and in the catch `if (isAbort(err)) return;`. Sure.

#### A3-2 | bug | medium-low | read
canvas/notes.ts:875-903 with main.ts `flushEdits` and platform/platform.ts:514-521. In a browser or
installed web app, `visibilitychange: hidden` runs `flushNoteEdit()`, which finishes the composer. A
person on a phone taps Add note, switches to another app to copy the words, comes back: the composer
is closed and the empty new note has been taken back (notes.ts:1168-1170). A part-written note is
closed too (and past 300-odd characters turned into a .md file in the background). The editor's own
rule says the opposite: "Alt-tab is not leaving" (notes.ts:831). Fix: on hide, write the words
(setNoteContent) and leave the editor open; or skip finish() while the composer's note is blank.
Not tried on a phone; fairly sure from the code.

#### A3-3 | bug | low | read
canvas/pen.ts:249-250 `erase()` walks every drawing on the board and skips only anchored ones. A
drawing inside a rolled-up fence is hidden (marquee, keyboard walk all skip it with rolledAway(),
input.ts:1219, 2454) but the eraser still rubs its strokes out, unseen. Steps: draw inside a fence,
roll the fence up, rub over the empty space. Fix: `rolledAway(it, rolled)` in the skip. Sure from
the code; Drawing is behind the Debug switch.

#### A3-4 | bug | low | read
media/transport.ts:99-103 `reportPlayError` and canvas/video.ts:36-40 toast "Could not play this
file/video" for every rejection, including AbortError, which play() raises when pause() or a new src
arrives before playback started (canvas/audio.ts:132 pauses the others on play;
playlist-queue.ts:215 repoints the shared player). Steps: press play twice fast on a clip still
loading, or Next twice fast: a false error toast. Fix: return when `err.name === 'AbortError'`. Not run
in a browser; the rejection itself is standard.

#### A3-5 | bug | medium | ran
canvas/renderers.ts:185-198 with import/formats.ts:814-816. `classify()` asks VIDEO_EXTS before
TEXT_EXT, and VIDEO_EXTS has `ts` (and `mts`). Drop a TypeScript file `app.ts`: it becomes a video
card that cannot play, not a text card. Also with Windows' own type for .ts
(`video/vnd.dlna.mpeg-tts`, read from this PC's registry). Ran: classify() answered `video` for
types '', 'video/mp2t' and 'video/vnd.dlna.mpeg-tts' (J:/cache/temp/audit3-3/c.mjs). The 'ts' in
TEXT_EXT can never be reached. Fix: drop.ts, for a `.ts`/`.mts` whose first byte is not 0x47 (the
transport-stream sync byte), take 'text'. Sure.

#### A3-6 | bug | low | read
ui/board-actions.ts:228-261 `resetSize` (the menu's Reset size, commands/item-meta.ts:149). `sized`
is indexed like `items`, but `before = snapshotGeom(...)` after the await drops cards that are gone
(layout.ts:711-729). Select many photos, Reset size, and Delete or Undo one while the files are being
measured: every later card takes its neighbour's size. Fix: a Map of id to size. Sure from the code;
the window is short unless many big pictures are selected. Undo repairs it.

#### A3-7 | bug | low | read
canvas/items.ts:332 rebuilds a card on every 'item' event, the note being edited too. An AI app that
tags, anchors or recolours that note (ui/mcp-cards.ts:402 flushes the editor only for `text` and
`note_style`), or a cloud combine, swaps the column under the editor: the person goes on typing into
nothing visible (the words typed before are still saved from the detached column). Fix: rebuild()
skips `.note-rich` while the card has `is-editing`, or flushNoteEdit() for every MCP edit of that
card. Fairly sure; not run.

### Files read in full (frozen copy, web/assets/js)
commands.ts; commands/: boards, connections, fences, file, item-meta, view, windows; canvas/:
note-model, notes, objects, outline, paper, pen, picture-shape, placeholders, playlist-queue,
poster, renderers, spatial, spotless, stills, strokes, surface, transport, tv, video, viewport,
waveform, web.

### Not reached
Nothing in the area. Parts only of files outside it (state, trash, layout, items, input, storage,
board-actions, audio, drop, containers, desktop/main.ts).

### Checked and dropped
- Cancel/Escape leaving typed words on a note: already C9. Audio play after a Timeline jump: C10.
  Queue stopping on a broken track: C11. demosaic toast after a board switch: C15. leaveTo across a
  board switch: C16. Eraser cost: C13. Line hover cost: C14.
- installUpdate not awaiting a save: the quit path flushes first (desktop/main.ts:1340-1346).
- CONNECT_ALL_MAX not applied to a selection: the comment says it is for the no-selection case.
- Align, Distribute, Same size with anchored cards or nothing selected: guards hold.
- svgSize() matching `stroke-width` as `width`: needs an unusual attribute order.
- The "title card alone" comment on deleteSelection (commands.ts:630) is not true (removeItems does
  commit for it); no visible harm beyond a receipt.

## Auditor 4: storage/, storage/cloud/, platform/, web/sw.js (frozen copy, 64dd2ee0)

Scripts: `J:\cache\temp\audit3-4\t1.mjs` to `t5.mjs`.

#### A4-1 | bug | high | ran
`web/assets/js/storage/storage.ts` shelveCurrent() (~1393 and ~1404).
The shelf silently deletes the oldest boards when the board on screen is one that is not kept (an empty
board, or the example as it came). `askBeforeEvicting()` is skipped for such a board ("takes no room"),
but `trimLibrary()` below still runs and drops every row past 24. The shelf goes past 24 easily:
duplicate_board / "Make a copy", opening an earlier version, "before Drive" copies and takeSlot's shelve
all add rows without trimming. On the web the row is the board's only copy.
Steps: 24 boards, make a copy of one, be on a new empty board, open another board or press New.
Proof (t3.mjs): 24 rows, duplicate (25), newBoard(): 24 rows, `brd0` blob gone, no question asked.
Fix: skip trimLibrary() (not the sweep) when the question was skipped, or ask whenever
`wouldTrim()` is not empty, kept board or not. Sure.

#### A4-2 | bug | medium-high | ran
`storage/session.ts:698` (noteChange list) and `storage/storage.ts:1969` (edits list); the writers are
`tour-model.ts:25 setTour()` and `state.ts:1491 setAudioOrder()`, which emit only `tour` / `audioOrder`
plus markDirty(). markDirty() emits `board` only when the board was clean, and on the web it stays dirty
after the first edit.
So a tour edit (stops, captions) or a playlist reorder is not autosaved, and the flush on closing the tab
does nothing either (`committedGen >= saveGen`). Reload: the change is gone. `ui/mcp.ts` set_tour goes
through commit(), which only emits `history`; that asks for an autosave but does not bump saveGen.
It also never emits `autosaved`, so a synced board's row can stay `sent: true` and a newer Drive copy
may replace it unasked. Desktop: the close flush does write it, but a write already running can mark the
board clean over it, and a crash loses it.
Proof (t1.mjs): real session.ts and state.ts: add cards, autosave, setTour (or setAudioOrder), autosave():
returns true, stored tour / audioOrder is still `[]`.
`deleteAhead()` (timeline.ts:894) emits only `history` and has the same fault (read only).
Fix: add `'tour'` and `'audioOrder'` to both lists, and `'history'` to the session.ts one. Sure.

#### A4-3 | bug | medium | ran
`storage/library.ts:62-67` putLibraryBoard().
If writing the index fails (quota, the likely time) the catch deletes the blob under `id`, also when the
row already existed. The blob had just overwritten the old one, so the row stays in the list with nothing
behind it: that board is gone. Reached by stashCurrent() on every switch, and by takeSlot's shelve() for
a board that is not on screen.
Proof (t3.mjs): row `brd5` exists, index write throws QuotaExceededError: `hasLibraryBoard` true,
`getLibraryBoard` null.
Fix: delete the blob only when the id had no row before. Sure of the code path; how often a full store
takes the blob and refuses the small index is not measured.

#### A4-4 | bug | medium-high | read
`storage/storage.ts` pushOnce()/pushBoardToCloud(), `storage/cloud/sync.ts:306` pushBoard(). Web, synced
board, two tabs. This is the Drive side of the known D3 (shelf), and D3's proposed fix does not cover it.
Both tabs read one sync row from IndexedDB. Tab A edits and pushes; the row's `seen` moves. Tab B still
shows the old board, but its `known.seen` now equals Drive's time, so it sees no conflict and never takes
the newer copy. One edit in B (noteUnsent sets `sent:false`), then focus after a minute away or the quiet
timer: `cloud:look` uploads B's old board over A's. Another computer with nothing unsent then takes the
old board unasked. B's own autosave is refused ("another tab"), but nothing refuses its pushes.
Fix: do not push from a tab that does not own the session slot (or keep `seen` per tab, so B gets the
conflict it should). Sure by reading; not run with two tabs.

#### A4-5 | bug | low-medium | read
`storage/cloud/sync.ts:295-308` with `commands/file.ts:468` cloudSignOut.
Signing out keeps the sync rows (by design: "boards you keep in Drive stay marked as kept"), and a row
holds a folder id of that account. Connect a different Google account: the old folder lists as empty, so
`!remote && known.seen` returns `gone`, dropSync() runs, with "Keep all boards" on the board is put on
the left-out list, and the person is told it "was deleted from Google Drive". Every board opened this way
stays out of the new account until "Put it back" one by one.
Fix: keep the account in the row (or check that the folder exists) and treat another account as never
pushed. Code path sure; NOT checked against real Drive whether an unreadable parent lists empty or 404
(a 404 would instead stop sync on every old board).

### Read in full
storage/: assets, cutouts, example, idb, json-canvas, library, matte-cache, mbrd, naming, session,
starters, storage, transfer, viewing-copy, zip. storage/cloud/: cloud, config, google, oauth, provider,
sync. platform/: electron, mcp-tools, platform, webmcp. web/sw.js. Outside the area, in parts: main.ts
(sync and close flush), commands/file.ts (sync), ui/library.ts (cloud cards, delete), tour-model.ts.

### Not reached
Nothing in the area. No browser, no real Drive, no desktop or Android shell was run.

### Checked and dropped
- Already in slop-audit-2026-12-29: two tabs on the shelf (D3), sweepLibrary outside inTurn (D4; I had
  reproduced it too), torn append with a zip inside (D2), meta.was uploads (D5), dropped File kept by
  reference (D6), announcements after an empty board (N1), transfer dates (N4), TV print (N6).
- A note's text gains `# ` and loses the blank line under its title on reopen: meant, tested in
  tests/mbrd.test.js (the lost font/size is D1). Only the lost indent of the first body line is not argued.
- pushBoard looks up pictures after pushOnce's awaits, against its own comment: a board switch in that
  gap needs another tab holding the board lock; not reproduced.
- A blank second window on the desktop can delete the shared `session` record (only "reopen where left").
- A second tab's cut-out sweep can drop pictures another tab's Undo would want back: too narrow.
- ensureBoardId/doc ordering in reopenFile, replaceWithFile, replaceWithRow, startFresh; ZIP reader bounds
  and ceilings; transfer file validation; WebMCP argument checks; service worker cache handling.

## Auditor 5: import/, mesh/, mesh.ts, optimize/

Paths are under `web/assets/js/` in the frozen copy. Scripts: `J:\cache\temp\audit3-5`.

#### A5-1 | bug | medium | ran
`import/drop.ts:565-569` with `spreadFolder()` (:1456-1468).
A person drops an Obsidian vault folder (a `.canvas` plus `attachments/pic.png`). The walk makes the subfolder a
`DiskFolder`, and the canvas branch keeps only plain files as companions (`files.filter(isFile && !canvas)`), then
`return []`. Every file in a subfolder arrives as a note "attachments/pic.png", and the toast tells the person to
"drop the canvas together with its files", which they did. The same `return []` throws away every other file in the
drop that the canvas does not name (a .txt dropped beside it simply vanishes; the code comment says the rest "is read
as its files").
Proof (`a.mjs`): board ends with one note, text `attachments/pic.png`; `unrelated.txt` is gone.
Fix: give importCanvas the DiskFolder entries too (their `path` is the vault path), and import what it did not use.
Sure.

#### A5-2 | bug | low | ran (rename and classify), read (export)
`import/canvas-file.ts:122`. Export to JSON Canvas names each file `safeName(item.name)`. Renaming a card ("IMG_1.jpg"
to "Beach") keeps no extension, so the zip holds `files/Beach`: Obsidian cannot show it, and dropping the export back
makes a plain file card, not a picture (`c.mjs`: classify gives `generic`). `ui/playlist.ts:918` already guards this
for songs. Fix: when the name lacks the stored extension (`meta.ext` / the asset's), append it. Sure.

#### A5-3 | bug | medium | ran
`import/preview.ts:133-134`. SubIFDs are followed only when the tag holds exactly one offset. Raw files that list two
or three (the usual DNG and NEF layout, from the format, not tried on a camera file) keep their large JPEG there; if
IFD0 or the next IFD has any small JPEG of 1 KB or more, that is taken and the marker scan never runs, so the card
shows a thumbnail.
Proof (`b.mjs`): same TIFF, SubIFDs count 1 gives the 150,000-byte preview; count 2 gives the 2,000-byte thumbnail.
Fix: when `sub.count > 1`, read `count` 4-byte offsets at the value offset (cap at MAX_IFDS) and queue them.
Sure of the code, fairly sure how common.

#### A5-4 | bug | medium | ran
`import/worker-jobs.ts:42-55`. The 120 s clock starts when a job is posted, but one worker does them one after
another and `drop.ts` posts up to six at once. So the limit is on the whole queue: dropping several big TIFF scans
(or HEICs over plain http, the libheif path) that each take over about 20 s makes the fourth, fifth or sixth "not
answer", which kills the worker and fails every job waiting on it. They land as named cards with no picture.
Proof (`d.mjs`, a fake worker taking 300 ms a job, limit 1000 ms): jobs 1-3 ok, 4 "did not answer", 5 and 6
"the decoder stopped". `tests/decoder-timeout.test.js` covers only a hung worker.
Fix: post one job at a time (a promise chain), so each clock times its own decode. Sure.

#### A5-5 | security | low | read
`import/slide.ts:307`, `import/page-one.ts:342`. A picture inside a .pptx or .docx goes to `createImageBitmap()`
with no pixel check. Every other foreign picture is asked about first (`overPixelBudget`, drop.ts:983, :1071).
A small Office file with a 60000x60000 PNG on page one decodes it (14 GB asked for) just by being dropped.
Fix: skip the picture when `await overPixelBudget(blob)`. 1 line each. Sure of the code.

#### A5-6 | bug | low | read
`import/page-one.ts:233-242` textOf() takes every `w:t` below a paragraph. Word writes a text box twice
(`mc:AlternateContent`: the DrawingML choice and the VML fallback, each with its own `w:txbxContent`), so the card
picture shows that text twice, run into the paragraph around it. Common in flyers and CVs.
Fix: skip elements under `mc:Fallback`. Sure of the walk; not tried on a Word file.

#### A5-7 | bug | medium-low | ran
`mesh/iges.ts:177`, `:481-492`. A surface's own transformation matrix (directory field 7) is applied only when the
surface is drawn untrimmed (`matrixOf(db, e, 0)` at :186). Under a trimmed surface (144) or a face (510) only the
144/510's matrix is used and the surface's is dropped, while the trim curves do get theirs (`curveOf`). The part
lands in the wrong place, or its trim curves miss the surface. Only the fallback reader (no CAD kernel).
Proof (`e.mjs`): a patch moved by 1000 in x draws at x 1000..1010 alone and at x 0..10 once a 144 uses it.
Fix: in surfaceOf() wrap the surface in its own matrix, as moved() does for curves. Sure.

#### A5-8 | bug | medium-low | ran (the tag readers), read (the swap)
`optimize/optimize.ts` carried(), `import/artwork.ts:58-68`. Optimize rewrites sound as Opus and the dialog says
"keeping its tags and its album art" (`optimize/ui.ts`). The tag and art readers know only ID3, FLAC and MP4, so an
Ogg, Opus, WAV or AIFF file that shrinks loses every tag and its picture. An MP3 whose cover is over 12 MB (which the
person said yes to at import) loses both as well: `coverArt()` is called without `lift`, the Oversize is swallowed by
`.catch(() => null)`, and `audioTags` answers [] for the oversized tag.
Proof (`g.mjs`): an Ogg with ARTIST gives []; a 13 MB-cover MP3 gives tags [] and Oversize, 13,631,491 bytes when
lifted. The original stays under meta.was until "Discard the originals".
Fix: pass lift in carried() (read the tags lifted too), and leave alone a file whose tags cannot be read (Ogg/Opus;
or read their Vorbis comments with readVorbis). Sure.

### Coverage

Read in full (frozen copy): every file in `import/` except the generated `formats.ts` (heif-worker.js and
tiff-worker.js included), all of `mesh/`, `mesh.ts`, all of `optimize/`. Also `bytes.ts`.
Not reached: nothing in the area. Outside it only the lines needed to follow a call. Vendored code not read.
No browser, Android or Electron run, so A5-5 and A5-6 are from reading.

Fuzzed (`f.mjs`): about 25,000 broken or mutated inputs through mediaFacts, coverArt, audioTags, embeddedPreview,
readPlan, bakedPreview, parseMesh (every format) and readPur. No hang over 1.5 s, no stray TypeError or RangeError.

Checked and dropped: already in the earlier audit (folder drops skip size questions, heal() not marking dirty,
Draco, WebP ANIM search, Optimize across a board switch, collada materials, spline cost, binary STL trailing
bytes, FBX shared geometry, unzip/cbz unpacking cost). Looked at and left: ID3v2.4 whole-tag unsync read twice
(rare), TIFF Orientation ignored by the vendored decoder (rare), Word content controls (`w:sdt`) skipped on page
one (not a layout engine), FBX PreRotation not read, 5.1 sound cut to front pair by Optimize (the comment says it
is meant), PLY/OFF/3DS/ZIP/CFBF/PE count and loop guards (held).

## Auditor 6: ui files a to e, ui/editor (frozen copy, 64dd2ee0)

Paths under `web/assets/js/`. Scripts: `J:\cache\temp\audit3-6` (rt.mjs, u.mjs).

#### A6-1 | bug | high | ran
`ui/editor/markdown.ts:178-192` with `:300-323` and `:331-339`. A heading, quote, table or `***` written straight under a
list item (no blank line, ordinary Markdown) is read as more words of the item. Edit the item, or only tick its box, and
it is written back escaped and indented, so it stops being a heading, quote, table or rule.
Proof (ran): `- item\n## Head\n` + one letter gives `- itemZ\n  \## Head\n`. Ticking `- [ ] do it\n## Head\n` gives
`- [x] do it\n  \## Head\n`. `***` becomes `_\*_`, a table keeps its pipes but is indented into the item.
Not U4 (fence only) and not V26 (view only; that note says the editor keeps the text).
Fix: the item loop also stops at `opensBlock(lines[j])` and at a table head (which also covers U4's fence). Sure.

#### A6-2 | bug | high | ran
`ui/editor/markdown.ts:91-92` and `:495-496`. A bare web address is read as ordinary words, so editing anything in its
paragraph escapes `_ * ~` inside the address. The app's own card then links to the wrong place, as does GitHub.
Proof (ran): `See https://en.wikipedia.org/wiki/Foo_(bar) now.` + one letter after "now" gives
`.../Foo\_(bar)`; `inlineTokens` then returns the url `https://en.wikipedia.org/wiki/Foo\_(bar`. `?f=*.js` gets `\*.js`.
Same for the inside of inline HTML (`<kbd data-k="a_">` gets `a\_`).
Fix: push `url` (and `html`) tokens as `raw: true`, or (to keep them editable) have escapeText skip stretches matching
the url pattern. Sure.

#### A6-3 | bug | medium | ran
`ui/editor/markdown.ts:201-211`, `:277`. A second paragraph of a list item (blank line, indented) or indented code under
an item loses its indent when one of its words is edited, so it leaves the list; a numbered list is cut in two.
Proof (ran): `- item\n\n  Second paragraph of item.\n- two` gives `- item\n\nSecondZ paragraph of item.\n\n- two`.
`1. a\n\n   Then restart.\n2. two` likewise. Six-space code under `- item` comes back with no indent at all.
Fix: keep the first line's indent of an edited paragraph (from its source lines) and put it on every line. Sure.

#### A6-4 | bug | low | ran
`ui/editor/markdown.ts:291` with `ui/markdown.ts` FENCE `(\S*)`. Editing inside a code block keeps only the first word of
the line after the fence. Proof (ran): ```` ```js title="a b.js" {1,3} ```` + one edit gives ```` ```js ````.
Fix: in blockLines take the info from `SOURCE`'s first line, or capture `(.*)` for the editor. Sure.

#### A6-5 | bug | low | ran
`ui/editor/markdown.ts:50`, `:181`. In a file with mixed line endings the stray `\r` stays on the lines, `BULLET`
(`(.*)$`) does not match it, so a CRLF list after a paragraph is read as words of that paragraph. One edit writes
`\- one`, `\- two`: the list is gone.
Proof (ran): `# T\r\n\r\npara\r\n- one\r\n- two\r\nlast\n` edited gives `para\r\n\- oneZ\r\n\- two\r\nlast`.
Fix: match the block rules against the line without its trailing `\r`. Sure.

#### A6-6 | bug | medium | ran (model), browser step read
`ui/editor/model.ts:299-333` (deleteRange) with `view.ts:347-359` (posOf). A selection that ends at offset 0 of the next
block, which is what a triple-click selects in Chrome (and Shift+Down from a line start), is taken to include that block.
Type over it: a heading below is pulled into the typed line and stops being a heading; a table, rule or front matter
below is deleted whole.
Proof (ran): `insertText({0,0},{1,0},'New')` on `Old line.\n\n## Title\n\nbody\n` gives `NewTitle\n\nbody\n`; with a table in
place of the heading it gives `New\n\nbody\n`. The browser's selection shape was not tried here (no browser).
Fix: in deleteRange (or posOf for a selection) when `z.o === 0 && z.b > a.b` and the block is not a plain paragraph,
pull `z` back to the end of block `z.b - 1`. Sure of the model part, fairly sure of triple-click.

#### A6-7 | bug | medium | ran
`ui/editor/view.ts:1470-1472, 1506-1511`. Find "cat", replace with "cats", press Replace (or Enter in the replace box)
three times: the same word becomes `catsss` and the bar never moves on. Any replacement that contains the search word
does it. runFind(true) keeps the first match at or after the start of the one just replaced, which is inside the new words.
Proof (ran the same lines on the model): `one cat, two cat` becomes `one catsss, two cat`.
Fix: in replaceOne take the first match at or after `m.from + rep.value.length`. Sure.

#### A6-8 | bug | low-medium | read
`ui/editor/view.ts:773-776`. In a screenplay Ctrl+Alt+1..8 is matched by physical key with no AltGr test, and Windows
reports AltGr as Ctrl+Alt. On German, French and similar layouts typing `[ ] { } # ~` (AltGr+digit) turns the line into
another element and the character is not typed. `[[` notes, `~` lyrics and `#` sections cannot be typed.
Fix: add `&& !e.getModifierState('AltGraph')`. Fairly sure; no such keyboard tried.

#### A6-9 | bug | low | ran
`ui/editor/view.ts:1506-1521`, `model.ts:713`. Replace in a screenplay ignores the capitals rule typing follows:
replacing `john` with `Mark` turns the name line `JOHN` into `Mark`, saved as `@Mark` (ran).
Fix: upper-case the replacement when the block is `sp` with a CAPS element. Sure.

#### A6-10 | bug | high | ran (fake DOM)
`ui/cutout-box.ts:148` (`press('letters')`) with `ui/dialog.ts:98-104` (holdStatus). Open Your cut-outs from the wallpaper
picker or editor, or from the "Added to your cut-outs / Show" toast, choose some and press Make letters. From then on
no toast and no busy bar is seen again until a reload: errors, Undo offers and progress all go into a closed dialog.
Why: the box calls `close()` and opens the collage in the same task. The collage's holdStatus notes its place while the
strips are still inside the cut-out box; the box's own restore runs after (on the `close` event), and the collage's
restore then puts `#busy` and `#toast` back inside the closed box.
Proof (ran `holdStatus` from the frozen copy on a small fake DOM, hold A, hold B, release A, release B): toast ends
in `cutouts`, not `body`.
Fix: holdStatus should remember the strips' first home once and give them to the last dialog still holding, else home. Sure.

#### A6-11 | bug | low-medium | read
`ui/documents.ts:636` (odfSheets), also `:580` (odfText tables). Only `table-cell` is taken; a merged area writes its
other cells as `table:covered-table-cell`, which are left out. In an .ods with a merged heading over two columns, every
cell to its right in that row moves one column left, under the wrong heading.
Fix: keep `covered-table-cell` too (it has no text, so it shows empty). Sure from the format; no file opened.

#### A6-12 | bug | low | read
`ui/board-actions.ts:407-431` (resetSize) with `layout.ts:711` (snapshotGeom drops ids that are gone). Sizes are matched
to cards by position after an await that reads the files. Delete (or undo the adding of) one selected card while large
files are still being read and the cards after it get each other's sizes; a board switch in that time writes nothing
wrong only because no id matches. Fix: map sizes by id. Sure from the code, the window is short.

#### A6-13 | bug | low | read
`ui/feed.ts` cullWindow. A tile holding a playing video is kept when scrolled out of view, but a tapped Spotify,
SoundCloud or YouTube player (mountEmbed) is not: scroll two screens and the music stops, and scrolling back shows the
offer again. Fix: also keep a tile that has `.embed-frame` mounted. Sure from the code; may be accepted, ask.

### Coverage

Read in full: ui/editor (all five), and ui files app-icon to export-options, plus feed and fence-prompt (all a to e).
Parts seen only as printed: the middle of collage-pieces.ts is a generated table. Callers followed into dialog users,
commands.ts (setCutHost), ui/markdown.ts (rules, listAt, inlineTokens), viewer.ts (edit session).
Not done: nothing opened in a browser; tests of these files not reviewed; no Firefox, phone or desktop.

Checked and fine: an untouched Markdown, plain or Fountain file is written back byte for byte (200,000 random files);
serializeRuns keeps the words (300,000 random lines); Enter inside dialogue keeps it dialogue; export box stale
previews and save-while-making; darkroom crop maths reading; SVG viewer allow-list for script and outside links.

Already in slop-audit-2026-12-29 and dropped: its U1-U18 (seen again: U1, U3, U4, U5).
Note on its "Markdown round trip ... unchanged, one edit stays local" (N, checked): A6-1, A6-2 and A6-3 show it does
not hold for lists with anything under them or for web addresses.

## Auditor 7: ui/ files f to o

#### A7-2 | security | medium | ran
`ui/mcp.ts:234-235`. `delete_cards` asks only when `trash.length + ids.length > TRASH_LIMIT`, but
`removeItems()` (`trash.ts:188`) also bins every note and sticker stuck to those cards.
Ran: bin at 149, delete 1 picture carrying 2 notes: mcp computes 0, so no question; 3 cards binned and
2 old bin entries dropped. (Undo in the same session brings them back.)
Fix: count the riders too (export the cascade count from trash.ts). Sure.

#### A7-3 | security | medium | ran
`ui/mcp.ts:450`, `367`. `own` holds timeline step ids, and a person's later change of the same thing
merges into the AI's step (`timeline.ts:562`, run merge). Only `asOneStep` seals the step; `set_tour`
(`commit`) and `change_settings` calls that commit (wallpaper, whimsy/palette `look|` runs) do not.
Ran: AI `commit('AI: set the tour')`, person then commits a tour change: the person's command has the
same step id, so it is "the AI's" and `undo` takes it back with no question.
Fix: `sealRun()` in `run()` after a call in EDITS. Sure.
(Not the audit's N8 / V16: those are steps the person makes while a call is running. This one is any time after.)

#### A7-4 | bug | medium | read
`ui/mcp-cards.ts:204-217` with `import/drop.ts:636-642`. `add_cards` with photos plus another file runs
`importFiles()` in two batches. `landed` is the first batch's command; anything the person does while
the second batch is read lands above it, and `asOneStep(..., landed)` folds it into "AI: add N cards".
Their edit is then the AI's: AI `undo` removes it unasked, and their own Ctrl+Z removes the cards with it.
Fix: fold only the commands that are the imports (collect one per 'imported' and check nothing else sits
between), or do not pass `first` when other commands intervened. Sure of the code path, not timed.

#### A7-5 | bug | medium | ran
`ui/mcp.ts:383` (also 366, 372). `go_to_step` does not check `timelineStale()`; the timeline strip
refuses every move on a stale history (`ui/timeline-view.ts:389,678`). Ran: board of 2 cards whose
history knows 1: `goTo(0)` then `goTo(1)` leaves 1 card. The other card is gone and undo stacks are
dropped. No question is asked and the tool says "Nothing is lost".
Fix: refuse in `go_to_step` when `timelineStale()`. Ctrl+Z past a refresh (`history.ts:205`) has no such
check either (that part is already in the audit as C4). Sure.
The audit's "Checked and dropped" says go_to_step needs no question because it keeps every step. That is
wrong on a stale history, as the run above shows.

#### A7-6 | bug | low | read
`ui/mcp.ts:188-191`. `open_board` of a board open in another window: `switchBoard()` brings that window
forward and returns true (`storage.ts:1453`), so the tool answers with the board still on screen here as
if it were opened; later edits go to that one.
Fix: refuse when `b.elsewhere`. Sure.

#### A7-7 | a11y | medium | read
`ui/library.ts:813-818`. Delete or Backspace on a board card: the card is removed (813) before
`root.contains(document.activeElement)` is asked (817), so focus has already fallen to `<body>` and
the next card is never focused. The keyboard is lost after every delete.
Fix: read "had focus" before removing the nodes. Sure.

#### A7-8 | a11y | medium | read
`ui/menu.ts:386` with `ui/library.ts:94-102`. Both listen for keydown on window in capture.
`stopPropagation()` does not stop another listener on the same target; the menu's runs first and closes
the menu, so the library's `isMenuOpen()` guard is false and the same Escape closes the whole board
list. Steps: open Boards, Menu key or ⋯ on a card, press Escape.
Fix: `if (e.defaultPrevented) return;` at the top of `library.ts onKey`. Sure.

#### A7-9 | a11y | medium | read
`ui/library.ts:916`. "Earlier versions…" opens its menu with no `focus: true`, so `openAnchored`
renders it without focus. Arrows go nowhere (library `onKey` returns while a menu is up, the menu
ignores keys it does not own), so a keyboard user cannot pick a version.
Fix: pass `focus` through `showVersions` (from `cardMenu`). Sure.

#### A7-10 | a11y | low | read
`ui/library.ts:126-135`. The Tab trap only holds what is inside `#library`; the Undo button for a
deleted board is in `#toast`, outside it, and Tab from the last stop wraps to the first. A keyboard
user cannot reach Undo while the list is open (it goes after 6 s).
Fix: include `#toast button` in `stops`. Sure.

#### A7-11 | bug | medium | ran
`ui/latex.ts:473-478` (readBlocks) and `1337-1343` (readInline). A `.tex` file with a NUL byte followed by
`V` or `v` and no NUL after it: `indexOf` gives -1, so `i = end + 1 = 0` and the loop starts the file again
for ever. Opening or previewing the file freezes the tab and eats memory.
Ran: `hello \0V world` and `hello \0v world` (12 bytes) both went past 100000 elements.
(A UTF-16 .tex file did NOT loop in my sample: it has later NULs. Only a crafted or damaged file.)
Fix: strip `\u0000` from the source in `renderLatex()` before the verbatim markers are put in. Sure.

#### A7-12 | bug | low | read
`ui/feed.ts:365-383`. A stuck note has no tile, and `paintRiders()` redraws only after a `layout()`. The
Feed's menu on a stuck note > Colour (`state.ts:1025`, an `item` event) changes nothing on screen until
something else lays the wall out.
Fix: in the `item` handler, `scheduleLayout()` when the id is a rider. Sure of the code path, not seen.

#### A7-13 | bug | low | read
`ui/outside.ts:44` with `desktop/outside.ts:165`. A second save from the other app while the first is still
being put in is ignored (`taking.has(id)`), and the shell already cleared `changed` when the first was read,
then set it again for the second. The board keeps the first version until something asks again.
Fix: remember the id and run `take()` once more in `finally`. Fairly sure, not run.

### Coverage

Read in full (all of `web/assets/js/ui` f to o in the frozen copy; there is no modal.ts): feed, fence-prompt,
flyout, fonts, get-app, hud, idle, inventory, jpeg, latex-doc, latex, leaving, library, link-props, look,
markdown, math, mcp-cards, mcp-read, mcp, menu, mobile-header, nowplaying, outside, overlays.
Also: platform/mcp-tools.ts, platform/webmcp.ts, desktop/mcp-link.ts, history.ts, and the parts of
timeline.ts, storage/storage.ts, storage/library.ts, trash.ts they call.
Files not reached: none in my area. Not checked: no browser, so A7-7 to A7-10 are from the code only.

Dropped:
- Already in slop-audit-2026-12-29: delete_board's words on the web (N3, was A7-1); unclosed `$$` line lost
  in markdown (V27); AI approval covering 50 undo steps (N8); Drive toggle without asking (N2).
- AI rename or delete of a board open in another desktop window: main.ts refuses it.
- Now-playing bar hidden if the same track is replayed during its exit fade: true by the code, too narrow.
- A font file named differently on two boards is not registered after a switch: too rare.
- UTF-16 .tex freezing the viewer: disproved for the sample.
- Very deep `columns()` repeats throw RangeError in latex: the viewer catches it.
- Menu key coordinates in the library: cannot be checked without a browser.

## Auditor 8: web/assets/js/ui, p to z (frozen copy, 64dd2ee0)

Checked against slop-audit-2026-12-29.md and -25.md after reading. Three of mine were already
there and are dropped: tour caption swallows the next press (V23), `reloadWhenReady` never reset
(V18), focused sidebar tick not repainted (V22). No browser or script run: all findings are "read".

#### A8-1 | bug | medium | read
ui/picture-palette.ts, recolourFromBoard(): `const pixels = await samplePixels(...)`, then
`const current = d.current(); ... d.setPigments(vars)` with no check that the same board and palette
are still up.
Do: with many pictures (decoded one by one), pick Dynamic or drop photos, then before the colours
arrive pick a named palette, or open another board.
Wrong: the old run writes the old pictures' colours anyway, over the palette just chosen
(setPalette() changes the same look object, ui/appearance.ts:445-452; setPigments() :309-321 writes
the colours, sets `derived` and saves), or onto the other board, which saves them. A board with too
few pictures to recolour keeps them.
Fix: `const look = d.current()` before the await; after it
`if (d.current() !== look || !autoOn(look)) return false;`. Sure: high.

#### A8-2 | bug | medium | read
ui/wallpaper-editor.ts:93-149; ui/wallpaper-picker.ts:229-232.
Do: in the wallpaper chooser, with a built-in wallpaper on screen, press Edit, then the cross or
Escape (or open another board, start a tour) before the editor appears (ownTheWallpaper() is
fetching every cut-out).
Wrong: the editor opens afterwards over the board with the chooser hidden, and its capture-phase
onKey swallows the board's keys. Escape cannot close it: closeWallpaperPicker() returns early when
the panel is not `is-up`, and it is the only outside caller of closeWallpaperEditor(). Only a reload
gets out.
Why: ready() tests `is-up` before each try, not after `if (await ownTheWallpaper()) return true;`.
Fix: after success, `if (!panel.classList.contains('is-up')) { letGoOfCopy(); return false; }`.
Sure: high by reading.

#### A8-3 | bug | low | read
ui/wallpaper-picker.ts:232 with ui/wallpaper-editor.ts:154-155.
Do: a board load or tour start while a piece is being dragged (or held from the tray).
Wrong: closeWallpaperPicker(false) calls closeWallpaperEditor() once, which only drops the drag and
returns true; `&& back` is false, so the panel is shut anyway and the editor stays, stuck as in A8-2.
Fix: when !back, `while (closeWallpaperEditor()) ;`. Sure: high, narrow to hit.

#### A8-4 | a11y | medium | read
ui/sticker-window.ts, tile(): the tile's `keydown` (Enter/Space: preventDefault, arm) also gets the
keys bubbling from the star button inside it. The star stops `pointerdown` and `click` only.
Do: Tab to a sticker's star, press Enter or Space.
Wrong: the sticker is armed and the star's click is cancelled, so a keyboard user can never pin or
unpin a favourite.
Fix: `if (e.target !== el) return;` first in the tile's keydown. Sure: high.

#### A8-5 | bug | low | read
ui/viewer.ts:128 (`if (s.gen !== boardGen) return;`), 299-302; ui/mcp.ts:168-193;
storage/storage.ts, shelveCurrent().
Do: be typing in a document in the viewer while an AI app calls open_board / create_board (or a
.mbrd is opened from the system).
Wrong: text typed since the last 1.5 s pause is thrown away without a word.
Why: shelveCurrent() files the outgoing board without asking the editor; flushEditor() is only
called at main.ts:608, board-actions.ts:329 and commands/file.ts:115. board:load then bumps boardGen
and the save that teardown starts is dropped. The cloud path is safe because handsOff() waits for
dialogs to close.
Fix: inject flushEditor() into storage and await it in shelveCurrent() before drainSave().
Sure: high on the path.

#### A8-6 | a11y | low | read
ui/search.ts:140-154.
Do: open Find, type, Tab to "Select all N matches" or another hit row, press Enter.
Wrong: the window capture handler preventDefaults and commits hits[at], not the focused button.
Find stays open when focus tabs out of it, so Enter and the arrows are also taken from whatever got
the focus.
Fix: handle Enter/arrows only when `e.target === field` (keep Escape). Sure: high.
(Not V21, which is Ctrl+K over a dialog.)

#### A8-7 | bug | low | read
ui/search.ts:80-98, 282-299.
Do: search a colour word on a board with unread pictures, arrow down the list while "Looking at the
colours" shows.
Wrong: when the read ends run() resets `at = 0`, so the highlight jumps to the top and Enter goes to
another card.
Fix: in readColours() keep the highlighted id across run(). Sure: high.

#### A8-8 | a11y | low | read
ui/tour-edit.ts:261-293.
Do: in the tour editor press Enter on a chip or "Add stop".
Wrong: the bar is rebuilt (`host.textContent = ''`) and only the caption caret is restored, so focus
drops to body and Tab starts from the top of the page. (Same rebuild as V23, another effect.)
Fix: remember the focused control and focus its replacement. Sure: high.

#### A8-9 | bug | low | read
ui/snapshot.ts, drawable() / planRender() and paintFence().
Do: roll up a fence, then export, or look at the board's picture in the board list.
Wrong: the board hides what the fence holds (`.is-rolled-away`, fences.css:132) and shows the name
bar; the export and thumbnail filter nothing, so they keep the hidden cards' shadows and lines and
the full fence, and the painters draw the hidden cards themselves.
Fix: filter `!rolledAway(i, rolled)` in planRender(); paint only the plate for a rolled fence.
Sure: high that nothing filters; what the Chromium DOM capture draws was not run.

### Coverage

Read in full: every ui/*.ts whose name starts p to z, pigments.ts included. Not read: the number
tables wallpaper-photos.ts and wallpaper-phone.ts. palettes.ts was skimmed (swatches). Nothing run.

Checked and dropped: rename and late tag read in playlist (V19, V20), viewer failed save (V28), tour
chip index (V24), voice note after board switch (V25), dialog `close` event racing a reopen in the
viewer (no reachable path), timeline marker's cancelled last frame (too small), Undo toast in the
tour editor (too narrow), relay() between two boards' custom-1 (looks only).

Checked and fine: settings sticking and repaint, sidebar.ts, quality/scheme/shade/scalebar,
sheet.ts, panel-stack.ts, pen-bar.ts, wordmark.ts, shortcuts.ts, toolbar.ts, timeline-view.ts,
tv.ts, tv-play.ts, tv-tennis.ts, update-box.ts, watched.ts, site-page.ts, zoom-pan.ts,
voice-note.ts, wallpaper cut/tray/pieces, palette.ts, palette-match.ts.

## Auditor 9: desktop/, mobile/, tools/, the .bat files, .github/workflows

Read on the frozen copy `J:\cache\temp\mbrd-snap` (commit 64dd2ee0). Paths below are inside it.
My scripts are in `J:\cache\temp\audit3-9`.

#### A9-1 | bug | medium | read

A failed last save does not stop the window closing, so the edits are lost.

- Where: `desktop/main.ts:697-731` (`reloadBoard`, `holdCloseForFlush`), `desktop/preload.ts:161-169`,
  `web/assets/js/main.ts:604-618` (`flushEdits`), `web/assets/js/storage/storage.ts:2145-2151`,
  `web/assets/js/storage/session.ts` (`writeToFile`).
- What happens: the board file cannot be written (held by another program for longer than the retry,
  disk full, USB stick pulled, network folder gone). The person edits and presses close or Ctrl+R.
  `writeDocument()` returns false, `flushEdits` ignores that (and swallows errors), preload sends
  `app:close-now` either way, and main closes. A toast may show for an instant as the window goes.
- Proof: the lines above. In the apps the autosave store holds only `{ file, view }` (`writeToFile`),
  so no other copy of the board exists. Every edit since the last good write is gone.
  A file changed by another program is NOT affected: that path writes a new file beside it.
- Smallest fix: the flush answers false when the file was not written; main then asks
  "Could not save. Close anyway?" before closing or reloading.
- How sure: sure from the code. Not tried in a real window.

#### A9-2 | bug | low | ran

The 15-minute spacing of "Earlier versions" is measured from the wrong time.

- Where: `desktop/backups.mts:55-65`.
- What happens: the copy keeps the source file's modified time on Windows. The first save after a
  quiet spell makes a copy stamped with yesterday's time, so the next save, seconds later, makes a
  second one. Each such session spends two of the 10 places and pushes a real older version out.
- Proof: `t.mjs` with the real `keepBackup` on a board with yesterday's mtime: first call kept a copy,
  a write seconds later kept a second copy (true, true).
- Smallest fix: take the newest copy's time from the stamp in its name, not from its mtime.
- How sure: sure.

#### A9-3 | bug | low | ran

"Earlier versions" is empty after the boards folder changes place.

- Where: `desktop/backups.mts:19-23` (`folderFor` hashes the full path).
- What happens: a portable copy on a USB stick gets another drive letter (or the whole portable or
  boards folder is moved outside mbrd). Every board looks new: no earlier versions, and the old
  backup folders are never used or pruned again.
- Proof: `folderFor` for `E:\mbrd\data\boards\a.mbrd` and `F:\...` gave `a-f03b9595` and `a-0f89d5ec`.
- Not the same as D18 of the 25 December audit (rename), which `moveBackups` now handles.
- Smallest fix: for a board inside the boards folder, hash its path relative to that folder
  (needs a one-time look for the old name).
- How sure: sure about the hash; how often people move the folder is a guess.

#### A9-4 | bug | low | ran

`server.bat` never recognises its own earlier server, and the old one keeps running.

- Where: `server.bat:17-31` against `server.bat:55`.
- What happens: the check looks for the full path `%~dp0tools\serve.py` in the command line, but the
  server is started as `python tools\serve.py` (relative). Run it twice: it says "Not this project's
  server", then the second server binds the same port anyway on Windows. The comment at lines 16-17
  ("fails to bind and says so") is untrue.
- Proof: the two lines; `p.py` bound a second `ThreadingHTTPServer` on a taken port with no error.
- Smallest fix: start it as `python "%~dp0tools\serve.py" %PORT% %LOCAL_IP%`.
- How sure: sure.

#### A9-5 | bug | low | ran

`save.bat` with a mistyped action and no keyboard input loops for ever.

- Where: `save.bat:96-128`.
- What happens: an unknown action (`save.bat quick-comit "msg"`) falls into the menu. With stdin
  closed (a script or an agent) `set /p` leaves CHOICE empty, "invalid choice", `goto menu`, for ever.
  Nothing is committed; the job just hangs and floods its log.
- Proof: `m.bat`, the same menu lines, run with `< nul`: 50 passes before my own guard stopped it.
- Smallest fix: before `:menu`, `if not "%ACTION%"=="" (echo [err] unknown action & exit /b 1)`.
- How sure: sure (on a copy of the menu lines; `save.bat` itself was not run).

#### A9-6 | bug | medium | ran (the pattern) and read

Sharing text that holds a link to the Android app keeps only the link.

- Where: `mobile/bridge/lifecycle.ts:17-21` (`textFile`).
- What happens: share a message such as "Recipe: two eggs... From https://x.test/p. Enjoy" to mbrd.
  The card is a link to `https://x.test/p.` (with the full stop) and all the other words are dropped.
- Proof: the same regex on that string gives `https://x.test/p.`; the `.url` body holds only it.
  The manifest comment says a shared LINK becomes a link card, not any text that has one.
- Smallest fix: make a link card only when the trimmed text is one URL (`/^https?:\/\/\S+$/i`),
  else a text card.
- How sure: sure about what is built. A title followed by a link, as some apps share, would then be
  a text card; allow "one line of title + URL" if that matters.

#### A9-7 | bug | low | read

On Android a download that cannot be saved fails with no message.

- Where: `mobile/bridge/share.ts:53-65` (`saveFromLink`).
- What happens: the person presses an export or download, picks a place, and the write fails (no
  space, the provider refuses). Only `console.warn`. They believe the file was saved.
- Smallest fix: show the app's error toast in that `catch`.
- How sure: sure from the code; not tried on a phone.

#### A9-8 | bug | low | read

The installer lets a portable copy go into `Documents\mbrd`, the installed app's boards folder.

- Where: `desktop/installer.nsh:580-599` (`mbrdFolder`), text at `:504` and `:707`;
  `desktop/boards.ts` `chooseFolder` (standard folder is `documents/mbrd`).
- What happens: pick Documents for a portable copy. It becomes `Documents\mbrd`, where an installed
  mbrd (now or earlier) keeps every board. The app files are mixed in with them, and the installer
  says "To remove it, delete the folder", which deletes those boards too.
- Smallest fix: in `mbrdModeLeave`, refuse a folder that already holds `*.mbrd` files.
- How sure: sure from the code; needs that particular pick, so rare.

#### A9-9 | bug | low | read

The update advice for a portable copy in a renamed folder makes a second copy inside it.

- Where: `desktop/updates.ts:409-410`, `desktop/installer.nsh:580-599`.
- What happens: the portable folder was renamed (say `D:\boards-app`). The message says "choose
  Portable, and pick this folder". The installer appends `\mbrd`, so an empty second copy appears
  inside and the old one is not updated.
- Smallest fix: `mbrdFolder` appends nothing when the picked folder already holds the `portable` file.
- How sure: sure from the code; only for renamed folders.

### Files read in full

- desktop: atomic.mts, backups.mts, board-names.mts, boards.ts, files.ts, main.ts, preload.ts,
  protocol.ts, csp.mts, trust.mts, store.ts, recent.ts, recent-list.mts, argv.mts, log.ts,
  mcp-link.ts, mcp-paths.mts, mcp-server.ts, mcp-protocol.mts, outside.ts, outside-names.mts,
  watched.ts, watched-list.mts, float.ts, app-icon.ts, updates.ts, small-update.mts, update.nsi,
  installer.nsh, electron-builder.yml, google-oauth.mts, google-login.ts, ffmpeg-accel.ts,
  format.mts, menu.ts, package.json; scripts/ (all); native/ (all); chrome/ (all .ts and .html,
  tsconfig).
- mobile: all Java under main, the bridge (all), tools/{stage-web,stamp-version,make-icons}.mjs,
  build.gradle, res/xml, capacitor.config.json.
- save.bat, desktop.bat, mobile.bat, server.bat, release.yml, ci.yml,
  tools/{gen-shell,gen-patch-page,web-server,smoke,shot}.mjs, tools/serve.py.
- Outside my area, for callers: ui/mcp.ts, platform/mcp-tools.ts, ui/watched.ts, ui/outside.ts,
  import/outside.ts, parts of storage/storage.ts, session.ts, main.ts, platform/electron.ts.

### Not reached

desktop/chrome/titlebar.css, desktop/test/smoke.spec.ts (head only), playwright.config.ts, the
tsconfigs, AndroidManifest.xml (part read, rest searched), the Java unit tests, gradle wrapper,
tools/{gen-app-icons,gen-collage,gen-dark-palettes,gen-formats,gen-og,gen-screenshots,gen-splash,
gen-stickers,gen-tier-palettes,grime-shots,palettes,preset-oklch,bench-compare}, qr.py, the oxlint
plugin, app-icons/art.mjs. No desktop window and no phone.

### Checked and dropped

- Already in the earlier audits: empty file in a watched folder loops (S1, V3); a window keeps the
  board it left (S4, V1); closing a crashed window waits 60 s (V2); `save.bat` one-time block (S15).
- A crafted video making ffmpeg read local files: needs known paths, not shown.
- Protocol path traversal: guarded. MCP card paths reading anywhere: by design.
- A store read error read as "nothing there": theoretical.
- A local page with a wrong `state` cancelling Google sign-in: trivial.
- update.nsi undo edge paths, release.yml re-run edges, mixed assets on a re-run: too unlikely.
- Android `MbrdStore.del` ignoring a failure; `MbrdAuth` stuck if the launch throws: edge cases.
- Outside sweep going by folder time (S7) and `changedElsewhere` comparing size only: the second is
  a stated shortcut.

## Auditor 10: css, index.html, _headers, ui/clean, tests

#### A10-1 | bug | medium | read
desktop/menu.ts:72-73,81-82 with canvas/input.ts:2510-2517 and main.ts:209-224.
Desktop app, cleaning game up: press Ctrl+Z (or Edit > Undo in the title bar menu). The game's key branch returns
without preventDefault for any key that is not Escape, Space, the code or a tool digit, so the native accelerator
fires, `bridge.onCommand` runs `cmds.undo()` with no `cleanActive()` check, and the frozen board under the dirt
changes (cards vanish or move, the dirt stays). Same for Redo, Duplicate, Select All, Find, Boards.
The header of clean.ts says the only board change is the one card on the way out.
Smallest fix: in `bridge.onCommand`, `if (cmds.cleanActive()) return;` (New/Open leave the game by board:load; keep
those two if wanted). Sureness: high on the code path, medium-high on Electron passing an unprevented key to the
menu (not run in the app).

#### A10-2 | test | high | ran
ui/mcp.ts:219,236,251,369,389,396,412,415 (every `await approve(...)`); tests/mcp.test.js:110-117.
No test runs a tool handler. tests/mcp.test.js checks only the `destructiveHint` marks and descriptions in
platform/mcp-tools.ts, and imports only `toolNames` from ui/mcp.ts. Proof: in a copy, every `await approve(` was
turned into `void (` (no question is ever asked before delete_board, empty_bin, delete_history, share...):
mcp.test.js passes 11/11. This is the one rule CLAUDE.md states for AI apps.
Fix: one test that wires initMcp with a fake link and a risk prompt that says no, calls delete_cards / empty_bin /
delete_history / delete_board and asserts nothing changed. Sure: high.

#### A10-3 | test | medium | ran
storage/storage.ts:706 `boardTurn` (acrossTabs: one Drive push of a board at a time across tabs and windows).
Proof: in a copy, `boardTurn` changed to `(id, work) => work()`; tests/cloud-board.test.js 21/21 and
tests/sync.test.js 40/40 still pass. Losing it makes a second window read the first's write as another device's.
The shelf lock ('mbrd-cloud-shelf', :797) has no test either (read).
Fix: a fake navigator.locks as in two-tabs.test.js, and assert the second push waits. Sure: high.

#### A10-4 | test | medium | read
tests/board-folder.test.js (and 5 others) use tests/fake-desktop.js, which re-writes desktop/boards.ts (freePath,
create, rename, trash) in the test. desktop/boards.ts and desktop/files.ts, the code that writes, renames and bins
the user's board files, are never executed by any test: only read as text (desktop-atomic:109-121,
desktop-board-names:56, desktop-trust:62). desktop/protocol.ts, store.ts, watched.ts, outside.ts, mcp-link.ts are
likewise never run (import graph walk from tests/). A rename onto an existing board, or a short write, in the real
code would not fail anything. Fix: move freePath/rename/trash into an .mts without Electron, as atomic.mts is.
Sure: high on what is run.

#### A10-5 | test | low | ran
tests/cloud-board.test.js:~133 and :~146 wait with unbounded `while (...) await` and share `drive.gate`; npm test
sets no --test-timeout. Proof: with `cloudTurn` removed in a copy, `node --test tests/cloud-board.test.js` hung
past 300 s with no report (with --test-timeout=8000 it fails properly). A real regression there hangs the suite.
Fix: add `{ timeout: 10_000 }` to those tests and clear drive.gate in a finally.

#### A10-6 | test | low | read
tests-browser/wallpaper.spec.js:451 `if (moves) expect(now.at).toBeTruthy(); else expect(now.at).toEqual(before.at);`
`now.at` is always set, so the "dragged, then let go" half cannot fail if the piece does not move, which is
what the test name ("both stay") is about. Fix: `expect(now.at).not.toEqual(before.at)`. Browser suite not run.

#### A10-7 | test | low | ran
tests/desktop-atomic.test.js:121 `assert.doesNotMatch(src, /\bwriteFile\(/)` does not match `writeFileSync(`.
Proof: a writeFileSync added to a copy of desktop/boards.ts and the file still passes.
Fix: `/\bwriteFile(Sync)?\(|createWriteStream/` (check store.ts/files.ts for a meant use first).

#### A10-8 | a11y | low | read
web/index.html:765 `<input id="ask-field">` has no label, aria-label or aria-labelledby; ui/dialog.ts sets only a
placeholder, and not for every question. A screen reader reaches an unnamed edit box (only the dialog is named).
Fix: `aria-labelledby="ask-title"` on the input. Then save.bat remakes 404.html. Sure: high.

### Coverage

Read in full: web/index.html, web/_headers, ui/clean/clean.ts, intro.ts, konami.ts, sound.ts, mess.ts.

Not read in full (be clear about this): ui/clean/art.ts and grime-lab.ts (not opened); web/assets/css (no sheet
read end to end: checked by script for unused selectors, same-selector overrides, `outline: none` with no
focus-visible replacement, and the reduced-motion blocks; dark and phone cases not looked at, nothing in a
browser); tests/ (scanned by script for no-assert, loop-only, skips, fixed waits; about a dozen files read in
part; mutations run on cloud-board, sync, mcp, teardown, desktop-atomic); tests-browser/ (searched, two spots read).

Checked and dropped: unused selectors (all built from templates, as the earlier audit says); no exact
same-selector property conflicts across the sheets; teardown drawer release order (mutated, does fail);
clean.test session-state reset check (logic holds); cloud push queue removal (does fail, see A10-5);
tv head link (has aria-label); outline:none sites (each has a replacement or is a caret field); paused media
resumed after a board switch mid-game (cards release their sources first); reduced motion in the game.

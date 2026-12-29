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

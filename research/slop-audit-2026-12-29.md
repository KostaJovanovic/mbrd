# Second audit: bugs, slop, tests, tools and speed, 29 December 2026

**Status: carried out** the same day, but for the few left in `third-audit-2026-12-29.md`. Bugs below were
in the app when this was written.

The 25 December audit read each file once. This one checked the 139 commits since, then
four agents read the app again without seeing the first audit's conclusions, and one more
tried to disprove every finding. It found what the first had missed, mostly faults
BETWEEN files. All notes and verdicts are in the appendix. **Where a verdict in "The
sceptic's verdicts" corrects a fix, follow the verdict.** IDs are new here and have
nothing to do with the IDs of 25 December.

## Built

- **C7, speed.** Every change to one card repainted the tag filter on all cards. On the
  benchmark board four times over (489 cards, all in view, headless Edge, one run each):
  tag all 1,758 -> 173 ms, undo that 1,994 -> 136 ms, anchor all 1,969 -> about 360 ms.
- `tests/two-tabs.test.js` waits for its result instead of 200 ms. It failed 1 of 10 runs
  made two at a time; nothing else failed.
- `tests/csp.test.js` skips a policy staged before the last edit of `_headers`.
- `tools/shot.mjs` opens the app headless for one-off scripts, and CLAUDE.md says to use it.

## Fix first: work lost or changed

| ID | what goes wrong | how often | proof |
| --- | --- | --- | --- |
| D1 | A note with a plain first line loses its font, size and alignment when the board is saved and reopened. It also makes the Timeline not match | often | ran, fix tried |
| C9 | Cancel or Escape in a note leaves the cancelled words on the card; opening it and pressing Save stores them | often | Edge |
| C5 | A save during a drag writes the half-way place into past Timeline steps | often, seldom seen | ran, fix tried |
| U3, U4 | Editing one item of a 4-space nested list moves later items; a code block under an item is broken | often, sometimes | ran |
| U1 | Cut and paste in a screenplay turns action and names into scene headings | often for screenwriters | ran, fix tried |
| N1 | Starting from an empty board, edits stop being sent to Drive by themselves (apps) | often, with Drive on | ran |
| C1 | After a Timeline step, a note follows the wrong photo, and that is saved | sometimes | ran, fix tried |
| C4 | Undo on a history that does not match removes a card Redo cannot bring back | sometimes | ran, fix tried |
| C6 | A board with an optimised picture, or some audio, reopens with its Timeline locked | sometimes | ran, fix tried |
| D6 | Delete a dropped file from its folder while mbrd is open: New board is refused, and before the first autosave the picture is lost | sometimes | Edge |
| U2 | Three presses of Escape in Edit picture throw the edit away | sometimes | Edge |
| S1 | Empty files in a watched folder keep new photos out | sometimes | ran |
| S4 | With two windows, a board cannot be opened because another window still claims it | sometimes | read |
| C3 | Empty the bin inside an inner board, go up, Undo: the picture is back with no file | rare | ran, fix tried |
| D3, D4 | Two tabs on one board: the older copy can replace the newer | rare | ran |
| D14 | Switching boards while Optimize runs strips the other board's originals | rare | ran |
| D2 | A power cut during a save can make the whole board unreadable | rare | ran |
| S7 | A picture opened in Paint 8 days ago and saved today is deleted at the next start | rare | read |

**Approval:** N2, an AI app can send every board to Drive without asking. N3, "delete
board" on the web does not say it is for good. N8, one yes to an AI's undo covers up to 50
steps. S2, a cancelled AI call still runs.

Smaller but met often: V22 (Ctrl+Z is dead after a tick in the sidebar), V23 (the first
press on Take the tour is lost after typing a caption), U5 (copying one word takes its
heading along), V26 (code after a list is flattened in the Markdown view), C12 (some photos
stay soft at high zoom), C10 (an audio card's play button dies after a Timeline jump).

## Slop

The new code is tight. About 120 lines can go: S8 (60, old "/patch in the board's place"
code in the desktop shell), D21 (14, one helper written three times), S9, S11, S12, S15 and
V29 (an import door nothing calls). N18 was refuted: do not do it.

## Tests

The suite is healthy: 3,433 tests in 12 to 15 s. Only 15 lines should go, and none were
cut yet: T1 and T2 (delete), T3 to T7 (trim). Missing: no test runs `runOptimize()` (D20).

## Slow tools

20.9 hours of waiting in 4.3 days. Own browser scripts 8.75 h, waiting loops 2.9 h, phone
1.7 h, full suite 1.6 h. Left for the maintainer: the rtk hook (107 failed calls, about
half an hour a week), the Playwright browsers (build 1243 is wanted, 1228 is on disk), and
`assumeChangesOnlyAffectDirectDependencies` in `tsconfig.json` (5.3 -> 1.6 s, but it can
miss an error two imports away, and the deploy does not wait for CI).

## Speed: no second 10x

Thirty actions timed on 489 cards. After C7 the slowest are Nudge (0.4 to 0.6 s),
Rearrange (0.2 to 0.4 s), anchor all (0.35 s) and Select all (0.24 s). Everything else is
under about 0.2 s. A first test board of 513 notes duplicated on top of each other froze
Rearrange for over 15 s; that is a chain of hundreds of notes stuck to notes, which nobody
makes, so it is noted and not counted.

## Not checked

No phone, no Firefox, no desktop window, no real Drive account. The tests were scanned and
not read one by one. V14, V30 and half of D22 have no verdict.

# Appendix: the notes as written


## The sceptic's verdicts

### Verdicts by the sceptic (2026-12-29)

Verdict | how known | how likely a normal user meets it | reason and fix.
"Node" and "Edge" mean my own script (J:\cache\temp\audit-verdicts), not the author's.

#### Lost or changed data, approval

- C1 HOLDS | Node, fix tried | sometimes | Go back a step after moving a note or a fenced card: dragging B carries the note that lies on A; the card is hidden. Only when something asked for the stick before the trip, which every save does. Fix: forget only the cards whose Desktop place changed, and not at all in the Mobile layout (there the note is packed away from its host and a new measure loses the stick). A resized fence needs refenceAround() too.
- C3 HOLDS | Node, fix tried | rare | Proposed one line works: the history of the other levels kept (`doc.timeline ?? null`, or the board on screen is asked).
- C4 HOLDS | Node, fix tried | sometimes | Undo on a stale board removes the card the history never saw. Proposed guard works. NEW beside it: one save plus a reopen makes a stale board count as good again (the save writes a fresh fingerprint over the old steps), and then Undo removes that card anyway. The guard needs a second line: write a fingerprint that can never match while `stale` is true.
- C5 HOLDS | Node, fix tried | often for the damage, seldom noticed | Only for a card moved at least twice; the Timeline's past is wrong, the board and Undo are right. Fix that worked: for the two layout sections, absorbDrift() writes a value into a stored board only where that board still has the old value.
- C6 PARTLY | Node, fix tried | sometimes (any optimised picture; audio whose peaks came before other keys) | The lock is real but not for good: one save and a reopen clears it. The proposed fix alone does harm: every existing board with audio peaks was signed the old way and would open as stale. Accept both the old and the new hash when reading, write the new one.
- C9 HOLDS | Edge | often | After Cancel or Escape the card shows the cancelled words, and opening it and pressing Save without typing stores them. Smaller fix in finish(): on discard, `align = alignWas; render(opened);` before onDone(null). `opened` is already there; the alignment at the start has to be kept.
- D1 HOLDS | Node, fix tried | often | Any note whose first line is not a title comes back with a title and loses font and alignment at every reopen in the apps, at every board switch on the web. It also makes the Timeline stale. The proposed one line (skip a sidecar equal to what noteMarkdown() gives for the stored item) fixes both.
- D3 HOLDS | read, author's script run again | rare | Two tabs on one board. Softened: the web keeps snapshots of the board (15 minutes apart), so part of the work can be got back from Earlier versions. Fix as proposed.
- D4 HOLDS | read, author's script run again | rare | A gap of milliseconds between two tabs. inTurn() is right, no nesting: trimLibrary() is finished before it.
- D5 HOLDS | read, author's script run again | rare | Needs an optimised board whose step is gone from the history. Strip the keys before the board is sent and before it is filed as the shared copy, or combine() sees a difference.
- D6 HOLDS | Edge | sometimes | Photo dropped, file deleted after the autosave: New is refused ("could not file this board"), export fails. A reload repairs all of it, so nothing is lost once the first autosave ran. An edit of the file in another program does the same. Fix right, but it holds every import in memory a second time: measure on a phone and with a large video. addFile() alone is enough, the held path takes the entry it makes.
- D7 HOLDS | read | rare | Apps only; the next edit writes it too. Fix right.
- D14 HOLDS | read, author's script run again | rare | B loses its HEIC or RAW original with no question. The dialog is gone by then and the strip blocks nothing. Fix: ask onThisBoard() before swapAssets() and before the poster and thumbnail passes.
- D15 HOLDS | read, author's script run again | rare | The bit in VP8X is right: `head[20] & 2`.
- D17 PARTLY | read, author's script run again | rare | True, but says too much rather than losing anything. Only through an AI app.
- D2 HOLDS | read, author's script run again | rare | Needs a power cut during a save that adds a zip-like file; the desktop also keeps backups. Simplest rule: prefer the last end record with `cdStart + cdSize === its own place`; keep today's answer when there is none.
- U1 HOLDS | Node, fix tried | often for anybody who writes screenplays | insertBlocks() with parseFountain() gives the file back unchanged for whole lines.
- U2 HOLDS | Edge, in the app | sometimes | The third Escape closes the darkroom; the question is left standing alone and the edit is gone. Fix right.
- U3 HOLDS | read, author's script run again | often with 4-space lists | Fix right.
- U4 HOLDS | read, author's script run again | sometimes | Fix right.
- N1 HOLDS | read | often in the apps with Drive on | `unkept` stays true, so automatic sending to Drive stops for that board. Fix right.
- N2 HOLDS | read | rare | Fix right (PERSONS).
- N3 HOLDS | read | rare | Wording only; right for rows without a `path`.
- N8 HOLDS | read | rare | Fix right.
- S1 HOLDS | read | sometimes | The proposed fix is WRONG for empty files: Explorer's "New text document" is empty first, and once in `seen` its words never arrive. Leave empty files out before the batch of 20 is cut and do not set `later` for them; the folder watcher tells again when they change. A file over 2 GB: the same, no `later`.
- S2 HOLDS | read | rare | Fix right; also covers S3 when the check is after pageReady().
- S4 HOLDS | read | sometimes with two windows | Same as V1. `shell.document` already keeps what the page last said, so showing() and windows:others can read its `path`. Clashes with S8, which removes that field.
- S7 HOLDS | read | rare | Fix right.
- V5 PARTLY | read | rare | The other window does write its board again after the wipe, but a board's file stays by design and is listed from the folder anyway. What comes back is one session record. Fix: flush the others before the wipe, not after.
- V15 HOLDS | read | rare | Only when the person switches board while an AI's file is read, and only for the text cards in the same call. Fix: onThisBoard() after the import.
- V20 HOLDS | read | rare | Effect is one unused picture until the next autosave and a needless save. Fix: go on only when byId(item.id) is still that card.
- V23 PARTLY | Edge | often for (a) | (a) true: one press on Take the tour does nothing, the second works. (b) wrong: the caption typed is kept when a card is pressed.
- V25 HOLDS | read | rare | Little harm: "Keep it" is pressed by somebody looking at the board it lands on.
- V28 PARTLY | read | rare | The bytes are in memory, so the save has no real way to fail. The other half is met with D6: a document whose dropped file is gone stays at "Opening it".

#### Other bugs and slowness

- C2 HOLDS | read, author's script run again | rare | Fix right (by id; swapItem() too).
- C7 HOLDS | Edge | sometimes | 300 notes tagged: 398 ms, 100: 83 ms. Fix right.
- C8 HOLDS | read | rare | A pointercancel runs the whole landing. Fix right for dropIntoBoard; the move itself is one undo.
- C10 HOLDS | Edge | sometimes | After a reload and one Undo the play button is dead; without the Undo it plays. Fix right.
- C11 HOLDS | read | rare | Fix right.
- C12 HOLDS | read | often at high zoom | Same zoom and same number of children means no sweep. Fix right.
- C13 HOLDS | read | rare | Behind Debug.
- C14 HOLDS | read | rare | 1 to 4 ms; leave it.
- C15, C16 HOLDS | read | rare | Words, and a wait of one picture.
- D8 = N7. D9 HOLDS | read | rare. D10 HOLDS | read | sometimes (new device).
- D11 HOLDS | read | often | The line came in with an early version, no reason written down. "Clear everything" clears it by itself.
- D12 HOLDS | read | rare | `only` is asked once per name, so the names can be collected in a first pass that takes nothing; "names that sort first" is not known inside one pass.
- D13 HOLDS | read | rare.
- D16 HOLDS | author's script run again | sometimes | Fix right.
- D18, D19 HOLDS | author's scripts run again | rare.
- D20 HOLDS | search | - | No test calls runOptimize().
- D22 PARTLY | STL run again, FBX not checked | rare.
- U5 HOLDS | author's script run again | often | Fix right for Markdown. In a screenplay give the bare words, not a paragraph block.
- U6 HOLDS | read | sometimes. U7 HOLDS | read | sometimes. U8 HOLDS | read | rare. U9 HOLDS | read | sometimes.
- U10 HOLDS | read | sometimes. U11 HOLDS | read | rare | The cache is meant for a second export; the limit is what is too high.
- U12 HOLDS | author's script run again | sometimes. U13 HOLDS | read | rare. U14 HOLDS | read | rare. U15 HOLDS | read | rare.
- U16 WRONG | read | - | Stated as meant in the comment above SAVE_COOLDOWN_MS: the button counts the time since the save instead of allowing repeats. A choice to ask about, not a bug.
- U17 HOLDS | read | - | One line.
- V1 = S4. V2 HOLDS | read | rare. V3 = S1. V4 PARTLY | read | rare | Only when the very same bytes are saved again; another save is taken.
- V6 HOLDS | read | often, harmless | One backup too many after a pause. V7 HOLDS | read | rare. V8 WRONG | search | - | Nothing calls it (V29). V9 PARTLY | read | rare | TIFF only.
- V10 HOLDS | read, not run | sometimes (screen recordings of odd width) | Fix right.
- V11 HOLDS | read | rare. V12 = S10. V13 HOLDS | read | rare. V14 not checked. V16 = N8. V17 HOLDS | read | rare.
- V18 HOLDS | read | rare | The board is stored first, so only the moment is bad.
- V19 HOLDS | read | sometimes. V21 HOLDS | Edge | rare | Find opens under the dialog and takes the first Escape.
- V22 HOLDS | Edge | often | After a tick, Ctrl+Z does nothing until the focus is moved. Fix: typingInto() leaves out checkbox (and range for Ctrl keys); keep the arrows of a slider.
- V24 HOLDS | read | rare. V26 HOLDS | read | often in documents | Cosmetic, view only. V27 HOLDS | read | rare. V30 not checked.
- N4 HOLDS | read | rare | Once per move to an app. N5 HOLDS. N6 HOLDS | read | rare.
- N7 HOLDS | read | rare | Do not clear after `await outside.drag()`: it returns before or while the drag goes on. Clear on the first match, and at the next press on the board.
- S3 HOLDS | read | rare | Covered by the abort check. S5 HOLDS | read | rare. S6 HOLDS | read | rare, unseen.
- S10 HOLDS | read | rare | Fix right.

#### Slop and tests (callers searched in app, tests, tools, desktop, mobile, workflows)

- S8 HOLDS | search | medium risk | The frame's own fallback (site-page.ts:52) would then do nothing instead of showing the page. tests/desktop-main.test.js counts two bare reloads and must say one. Keep `document`: S4 needs it.
- S9 HOLDS. S11 HOLDS | tests/version.test.js imports semver(), keep it. S12 HOLDS | six calls in tests/desktop-recent.test.js pass `true`. S13 HOLDS, nothing gained. S14 HOLDS. S15 HOLDS | no test names it. S16 HOLDS (33 lines). S17 HOLDS.
- D21 HOLDS | fill.ts and optimize.ts can import lanes() from storage/zip.ts today; no move to util.ts needed.
- V29 HOLDS | Also tests/desktop-trust.test.js:69, tests/platform.test.js:96, tests/fake-desktop.js:60 and the header comment of MbrdFiles.java.
- N9 HOLDS, about nothing saved after the imports. N10 HOLDS. N11 HOLDS, leave. N12 HOLDS for `date: dateOrder`; leave the rest. N13, N14, N15, N17 HOLD. N16 HOLDS | cuspL leaves lab-pigments.js, which lab.html does not use.
- N18 PARTLY | read | Do not do it: trashing a shared file without this leaves it readable to anyone with the link.
- U18 HOLDS (words only).
- T1 HOLDS | Node: with api.github.com taken out of the policy in a copy, tests/csp.test.js fails. T2, T3, T4, T5, T6, T7 HOLD | read.

## N: app code since 25 December

### App audit: what changed since 1d240050

Paths start at `web/assets/js/`. "Ran" means reproduced in Node, "read only" means found by reading.

#### Findings

##### N1 BUG - storage/session.ts:244,248,350 - 0 lines - risk low - ran
On the desktop and the phone, once a new empty board has been autosaved, no later save in that
window announces itself. `unkept` is set to true at line 350 (nothing to keep), and only that same line
can set it back. As soon as the board has a file, writeSnapshot() returns at line 344, before it.
Wrong result: open the app on an empty board (or press New), wait for one autosave, then add cards. The file
is written, but the event 'autosaved' never comes. main.ts:915 starts the automatic cloud push from that event,
so edits stop going to Drive while the board stays open (until focus after a while away, Sync now, or a restart).
The "Saved" mark (ui/hud.ts:68) and noteChanged() for settings (storage.ts:667) stay silent too.
Evidence: a Node script with the real session.ts and a fake shell: 0 events after two edits when the board began
empty, 1 when it began with a card. The file path was set in both.
Fix: `unkept = false;` before `return writeToFile()` (or at the top of writeSnapshot()).

##### N2 BUG - ui/mcp.ts:100 (PERSONS), ui/settings-schema.ts:509 - +1 line - risk low - read only
An AI app can send every board to Google Drive with no yes from the person. `change_settings` takes every
`check` control with get and set, and `opt-cloud-all` ("Keep all boards in Drive") is one. It shows whenever an
account is connected. Input: change_settings {id:'opt-cloud-all', value:'true'}. Its set() calls setKeepAll(true) and emits
'cloud:look', which runs push() and pushShelf(): all boards are uploaded. The rule in CLAUDE.md and the tool's own
INSTRUCTIONS say that what goes to the cloud is approved first, and the `cloud` tool does ask.
Fix: add 'opt-cloud-all' to PERSONS (or ask approve() for it).

##### N3 BUG - ui/mcp.ts:219 - 1 line - risk low - read only
The question for `delete_board` says too little on the website. `b.inFolder` is false there, so it says
"It is taken off the list of boards." But deleteLibraryBoard() removes the row with its blob, which is the only
copy of that board. A person can say yes to losing a board while thinking it is only unlisted.
Fix: say it is deleted for good when the row has no `path`.

##### N4 BUG (small) - storage/storage.ts:1530 (fileNewBoard), 2425 (listBoards) - ~2 lines - risk low - read only
Boards brought in from a transfer file lose their dates in the apps. fileNewBoard(..., at) stores the old date on the row,
but the file is written now, and listBoards() then sees `file.at > row.at` and treats the file as changed by another
computer: `at` becomes today, and `newer: true` marks the picture as out of date. So all the boards come in as
"changed just now", in the order they were written, and passing `at` does nothing there.
Also makes needsSending() read a transferred board again for its picture.
Evidence: desktop/boards.ts create() sets no file time.
Fix: either drop `at` for a file-backed board, or have create() take the time and set it on the file.

##### N5 COMMENT - storage/cloud/sync.ts:4 - 0 lines - risk low
The header says "timeline.ts, combine()". combine() is in combine.ts; timeline.ts has layCombined().

##### N6 BUG (small) - storage/transfer.ts:165 (boardPrint), board-schema.ts:474 - +1 line - risk low - ran
A board with the TV on it never has the same print twice. serializeLevel() writes `meta.at = Date.now()` on the TV card at
every save, and boardPrint() takes out only `view`. transferAll() saves the open board again each time. So: Transfer all twice with
no edits in between, open both files in the app, and the open board comes in twice (bringTransfer() takes it for a changed one).
Ran: packBoard() of one unchanged board 20 ms apart: same print without a TV, different print with one.
Fix: drop the TV card (or its `at`) in boardPrint() before hashing.

##### N7 BUG (small) - import/outside.ts:22-32, import/drop.ts:224 - +1 to 3 lines - risk low - read only
A file dragged out of the desktop window cannot be dropped back in later. noteDraggedOut() keeps the names and sizes of the last
drag out until the next one, and nothing ever clears them. Input: drag photo.jpg from the board into a folder, delete the card,
then drag that photo.jpg from the folder onto the board (or onto any other board, in the same window, hours later). isDraggedOut() says yes,
the drop returns, and nothing lands and nothing is said.
Evidence: noteDraggedOut() has one caller (ui/outside.ts:33); no other line writes `out`.
Fix: forget the list once the drag is over (after `await outside.drag(files)` in dragOut(), one turn later), or the first time it matches.


##### N8 BUG (small) - ui/mcp.ts:360-375 (undo), 450 (own) - ~3 lines - risk low - read only
One yes covers more than it says. `undo {steps: 50}` asks "The next step back is one you made: X", and after one yes takes back up to 50 steps,
all the person's own. The next edit then removes the stepped-over steps from the history for good (timeline.ts:541-545), so it is not always repairable.
Second half: line 450 marks every step that appeared while an AI call ran as the AI's, the person's own included. An add_cards call that is
still reading a file is long enough for the person to move a card; that move can then be undone with no question.
Fix: say how many steps in the question ("up to 50 steps, the first is X"). The second half is rare and can wait.

##### N9 DUP - ui/mcp.ts:69, ui/mcp-cards.ts:50, storage/storage.ts:1537 - 2 lines net - risk low
Three identical new helpers for "1 card / 2 cards" (`plural`, `plural`, `some`). 57 more places in the app write `=== 1 ? '' : 's'` by hand,
seven of them in storage.ts itself (1102, 2233, 2235, 2314, 2316, 2487, 2488).
Fix: one exported `plural` in util.ts, used by these three. Leave the inline ones until somebody is there anyway.
(ui/editor/view.ts:1169 differs: it groups thousands.)

##### N10 DUP - storage/storage.ts:63, platform/electron.ts:419 - 1 line net - risk low
The same regular expression strips Electron's "Error invoking remote method" from an error. Fix: export one from platform/electron.ts or util.ts.

##### N11 DUP - storage/mbrd.ts:906, storage/cloud/sync.ts:578 - about 2 lines net - risk medium
"Into this Map, or into the store" is written twice with the whole Asset record spelled out. A field added to Asset has to be added in both.
Fix: one `keepAsset(into, hash, blob, kept)` in storage/assets.ts. Low value; do it only with the next change there.

##### N12 DUP/WRAPPER - arrange/arrangements.ts:637, 700-704 - about 4 lines net - risk low
`date: items => dateOrder(items)` can be `date: dateOrder`. The rows colour, light, date, added and filesize of ORDERS are one line five times:
`...Object.fromEntries(['colour','light','date','added','filesize'].map(by => [by, items => inOrder(items, by)]))`. Only the first is a clear win.

##### N13 WRAPPER - storage/mbrd.ts:9 - 1 line - risk low
`export { mimeFor } from './assets.ts'` only passes a function on. Its two users (storage/cloud/sync.ts:8, storage/transfer.ts:12) can import it from assets.ts.
Evidence: no test, tool or worker imports mimeFor from mbrd.ts.

##### N14 WRAPPER - main.ts:858, 863, 941 - about 3 lines - risk low
Dynamic imports of cloud.ts, sync.ts and provider.ts, all three imported at the top of the same file (lines 15, 16, 18). They split nothing
and delay nothing: the bundle is one file. Fix: add the names to the imports at the top.
The same pattern in storage/storage.ts (5 places), commands/file.ts:150, ui/cloud-connect.ts:21 and ui/library.ts:446, 585 is not listed as a finding:
storage.ts may avoid an import cycle that way, and nothing is gained on screen.

##### N15 WRAPPER - ui/mcp-cards.ts:398, 411 - 1 line - risk low
`holding(id)` builds a Set of every card to ask about one. `byId(id)` (already imported there) says the same.

##### N16 DEAD (exports) - 0 lines - risk low
Exported and used only in their own file, tests, tools, desktop and mobile included: canvas/tv.ts TV_BOX and dialX, storage/transfer.ts TRANSFER,
ui/mcp-cards.ts joinCards, ui/wallpaper-tray.ts fillTray, arrange/arrangements.ts toneOf, ui/pigments.ts cuspL, geometry.ts latticeSide,
clipboard.ts cloneItem and clearClipboard, board-model.ts MOBILE_COLUMN_OPTIONS. Fix: drop the word `export`. All are used inside.

##### N17 WRAPPER - ui/pigments.ts:795 - 1 line - risk low
`const accentH = accent.h;` is an alias left over from the removed "keep away from the sheet" step. Use accent.h.

##### N18 OVERBUILT - storage/cloud/google.ts:513-526 - 0 lines - risk medium
trash() now sends a DELETE of the public permission for every file first, and only shared links were ever public. Purge, the sweep and thinned
versions therefore make two requests for each file. Slower, not wrong. Fix, if it is felt: unpublish only files from the shared-links folder.

#### Checked and dropped
- combine() with the TV on the board: ran, combines correctly.
- PHONE rows against PHOTOS after the cut-outs were merged: ran, every index exists and every shape matches.
- driveFate() and commit() in ui/library.ts: the board is deleted here before the Drive copy, so "keep all boards" does not send it back.
- go_to_step in ui/mcp.ts asks nobody: it keeps every step.
- ui/watched.ts: files are only marked as taken after a save that worked, and duplicates are skipped by name and date.
- New command keys: every one has a caller. zoom-tiny, origin-mark and no-axes: no leftovers.

#### Read
By hunk, with new files whole: all 135 changed files under web/assets/js that the diff names, version.js and formats.ts left out as told.
New files read whole: storage/transfer, combine, tv, arrange/fence-room, import/outside, platform/mcp-tools, platform/webmcp, commands/windows,
canvas/tv, canvas/placeholders, ui/mcp-cards, ui/outside, ui/card-facts, ui/cloud-box, ui/copy-picture, ui/get-app, ui/site-page, ui/tv,
ui/tv-play, ui/tv-tennis, ui/update-box, ui/voice-note, ui/watched.

#### Not reached
- Nothing was opened in a browser, a desktop window or a phone. N2, N3, N4, N7 and N8 are from reading only.
- wallpaper-photos.ts and wallpaper-phone.ts are number tables: checked by script, not by eye.
- Real Google Drive answers, and the native side of the desktop and Android calls (the other agent has those).

#### Totals
BUG 7 (N1-N4, N6-N8), COMMENT 1, DUP 4, WRAPPER 4, DEAD 1, OVERBUILT 1. Lines that can go: about 15 net. The bug fixes add about 10.

## S and T: shells, CSS, tools, tests since 25 December

### Everything but web/assets/js, changed since 1d240050 (agent notes, 2026-12-29)

Read-only audit. "ran" = reproduced in Node, "read only" = found by reading.

#### Part 2: CSS, desktop, mobile, tools

##### Desktop shell

- **S1 BUG** `desktop/watched.ts:104-109,124-125` with `web/assets/js/ui/watched.ts:55-70`. Lines: 0. Risk low. **ran** (takeWatched).
  An empty file (a new `todo.txt` of 0 bytes) in a watched folder is answered "still being written" for ever, because `whole()` gives 0 both for "not finished" and for "empty". The page then asks again every 1.5 s for as long as the board is open. `inTurn` is one queue for all fences, so every other watched fence stops getting files too. 20 such files that sort first fill the batch, and a finished photo behind them never lands. A file over 2 GB does the same: `readFile` throws each time and `later` is set. Ran: 21 empty files and one photo answer `{ files: [], later: true }` every time.
  Fix: let `whole()` answer null for "not settled" and 0 for a settled empty file, and put an empty or unreadable (ERR_FS_FILE_TOO_LARGE) name in `seen` instead of `later`.

- **S2 BUG** `desktop/mcp-link.ts:132,141,150-152`. Lines: 0. Risk low. **ran**.
  A cancelled AI call still runs if the cancel comes before the page has the call. `cancel()` only works on ids in `asked`, and a call gets there only after its files are read and the page is ready (up to 60 s while mbrd starts). Ran: `add_cards`, then a cancel, then the AI app disconnected, then the page became ready: the page still got `mcp:call add_cards`. So an AI app that gives up during a slow start and tries again puts the cards on twice, and an approval question can appear with nobody waiting for it.
  Fix: keep a set of cancelled ids (or an AbortSignal per call) and check it in `ask()` after `pageReady()`.

- **S3 BUG** `desktop/mcp-server.ts:49-54,124`. Lines: 0. Risk low. read only.
  The same hole one step earlier: `(await linked()).call(tool, args, signal)` never looks at `signal.aborted`. A call cancelled while mbrd is being started has an already aborted signal, whose `abort` event never fires again, so the call is sent anyway.
  Fix: `signal.throwIfAborted()` between `await linked()` and `.call`.

- **S4 BUG** `desktop/main.ts:1399-1404` (`showDocument`). Lines: 0. Risk low. read only.
  A window keeps the file of the board it had before. In window A open "Trip", press New Board, add nothing (an empty board gets no file, so `path` stays null and `shell.path` stays Trip.mbrd). In window B open Trip: `windows:show` finds A and raises A, which shows an empty board. Trip cannot be opened, renamed, moved or binned from B until A gets a file or closes. The board list also says "In another window". A crash or Ctrl+R in A brings back Trip.
  The comment says why the path is kept: a crash in the middle of a load. That needs only `windows:mine`.
  Fix: two fields. `path` follows the page exactly (used by `showing()`, `windows:others`), and the last file is kept beside it for `windows:mine` only.

- **S5 BUG** `desktop/main.ts:538-548,584-586` (`reveal`). Lines: 0. Risk low. read only.
  Started by an AI app, mbrd is meant to show without taking the keys. On a slow start (over 4 s) the fallback timer calls `reveal()` first and uses up `startedByAi`. Then the page loads and `reveal()` runs again as an ordinary start: `win.show()` takes the focus from what the person is typing in.
  Fix: return from `reveal()` when `win.isVisible()` already.

- **S6 BUG (small)** `desktop/mcp-server.ts:104-110` (`linked`). Lines: 0. Risk low. read only.
  "Two calls at once start one mbrd" holds only the first time. After mbrd was closed, both calls wait on the same dead `joining`, both see `have` (closed) and both run `join_()`: two mbrd processes are started and one of the two pipe connections is never used again. The single-instance lock ends the second process, so nobody sees it.
  Fix: compare: `if (!joining || (have && joining === seen)) joining = join_()` with `seen` the promise that was awaited.

- **S7 BUG (small)** `desktop/outside.ts:27-36` (`sweepOutside`). Lines: 0. Risk low. read only.
  The seven days count from the folder's own time, which changes when a file is made or renamed in it, not when a program saves in place (Paint and Notepad do). A picture opened in Paint for eight days and saved this morning while mbrd was closed is deleted at the next start of mbrd. The same picture saved while mbrd was open is in the card already.
  Fix: use the newest time of the folder and the files in it.

- **S8 DEAD** `desktop/main.ts`: `backToBoard` 733-753, `showPage` 767-778, the `returning`, `boardShown` and `document` fields and their branches (458, 462, 464-466, 629-630, 699, 716, 759-764, 1172-1177, 158). About 60 lines. Risk medium.
  "/patch in the board's place" does not happen any more. Patch notes and Privacy open in a frame over the board (`web/assets/js/ui/site-page.ts`), and `patchNotes` is that. The only `location.href` left to such a page is the frame's fallback for "offline, or a host that will not have it framed" (site-page.ts:52), and the desktop serves the page from its own disk. Searched: `location.href|assign|replace` in all of web/assets/js, `href="/` in index.html, `patchNotes`.
  Fix: let `will-navigate` load only the board's own address and refuse the rest, and take the state out. The smoke test "What Changed shows the changelog" already checks the frame. Wants one run of the desktop app.

- **S9 DUP** `desktop/boards.ts:175-187` is `sweepTemps()` of `desktop/atomic.mts:104` written again (stat, `STALE_TMP_MS`, unlink, log). About 9 lines. Risk low. `store.ts:136` already uses the helper.
  Fix: `for (const name of await sweepTemps(dir, '.mbrd-tmp', Date.now())) log(...)` before the loop, and drop `STALE_TMP_MS` and `unlink` imports if unused.

- **S10 DUP / BUG (small)** `desktop/boards.ts:10,227`: `rename` uses the bare `fs.rename`, while `bring()` beside it uses `moveTo()`, which tries again for a third of a second because Windows refuses a rename while a virus scanner reads the file (`atomic.mts:48-60`). A board renamed right after a save can fail on that. 1 line. Risk low. read only.
  Fix: `await moveTo(from, to)`.

- **S11 OVERBUILT** `desktop/scripts/version.mjs:12-16,18-22,27`, `.github/workflows/release.yml:108,159,466`. About 8 lines. Risk low (release only). `semver()` answers its own argument and `label` is always equal to `version` since the stamp became 1.0.x. Fix: one value, `version`, and `LABEL` reads it.

- **S12 OVERBUILT** `desktop/recent-list.mts:25-28`: `caseless` is always `true` (`recent.ts:29` is the only caller, and `initRecent` is off on Linux). 2 lines. Risk low.

- **S13 OVERBUILT** `desktop/chrome/titlebar.ts:154-165,174`: `WORDS` is a table of functions that take an offer and never use it. 0 lines, plainer as a table of words. Risk low.

- **S14 COMMENT** `desktop/test/smoke.spec.ts:378` says "A 2 by 2 picture": it is 64 by 64. `:238-243` says "a flush that nothing answers" and "without the 10 s wait": the board's page is there to answer now, and the wait is 60 s. 0 lines.
  `mobile/.../MbrdWidget.java:18` says "" means "whichever was written last"; `MbrdHome.recent()` puts the one opened last first.

Read and found nothing: desktop files.ts, atomic.mts, backups.mts, google-login.ts, google-oauth.mts, float.ts, recent.ts, outside-names.mts, watched-list.mts, mcp-paths.mts, mcp-protocol.mts, menu.ts, updates.ts, small-update.mts, update.nsi, installer.nsh, scripts/, chrome/; all changed Java.

#### Scripts, tools and CSS

- **S15** DEAD, `save.bat:245-250` and the `1.0.1` cases at `:201-202` and in `:heldrelease` (`:575`, `|| VERSION === '1.0.1'`), about 8 lines, risk low. A one-time step: it looks for `RELEASE_COMMITS = [966]` in version.js and moves 1.0.0. `version.js` now says `[1034]` and the version is 1.0.40, so the text can never be found, and each push starts PowerShell once for nothing. The two `1.0.1` cases belong to the same step. Fix: delete the block with its comment and both `1.0.1` tests; keep the `.0` test.
- **S16** OVERBUILT (style), 0 lines, low. 33 `calc(calc(...) ...)` in chrome.css (13), mobile.css (15), wallpaper.css (2), editor, sidebar, status (1 each), left by the swap from `max(12px, env())` to `calc(12px + env())`. The inner `calc` does nothing. Worth doing only when those lines are touched.
- **S17** COMMENT, `web/assets/css/mobile.css` `.feed-band`: says it is "the caption rule of the fence on the canvas (fences.css), laid flat". The fence's caption has no rule any more (`border: 0`, fences.css `.item-bar`). Drop that sentence.
- Read and found nothing in the rest: every class, id, data attribute, custom property and keyframe in all the sheets was checked against index.html, the generated pages and all of `web/assets/js` with a script (ran). What it listed is all built from a template in the code (`web-c-${}`, `pack-${kind}`, `tex-${}`, `exit-…`, `np-line-…`), so no dead selector was found. The dark colour-blind notes and the shadow rules under Light were checked for order and weight: right.

#### Tests

Ran get-app, csp, version, nudge-scope, settings-panel and wallpaper as they are: 98 tests, all pass. No cut was tried out.

- **T1** DELETE, `tests/get-app.test.js:52-55`, 5 lines, low. "the policy lets the page ask for them" asks if `connect-src` has api.github.com. `tests/csp.test.js` "no module names a remote host the policy does not allow" reads the same address out of ui/get-app.ts and fails when `_headers` loses it: no other directive names that host.
- **T2** DELETE, `tests/version.test.js:25-27`, 4 lines, low. "the 1.0 release is 1.0.0" gives `versionLabel()` the first number of its own list, so it answers 1.0.0 whatever that number is. The test above it (`at(700)` is 1.0.0) and "both lists are ascending" catch every break it could.
- **T3** TRIM, `tests/settings-panel.test.js:345-346`, 2 lines, low. Checks that the removed `opt-auto-palette` checkbox is still gone. The palette menu's own list, three lines above, stays.
- **T4** TRIM, `tests/wallpaper.test.js:72`, 1 line, low. A second copy of the `PALETTE_PIECE` table, edited each time the table is. The loop under it (every name is a real picture) is the check, and stays.
- **T5** TRIM, `tests/teardown.test.js:76`, 0 lines, low. Pins the parameter type of `fieldSig()`; this range had to edit it for a type change alone. Match `/function fieldSig\(/`. The next assertion holds the behaviour.
- **T6** TRIM, `tests/appearance.test.js:236`, 0 lines, low. Pins the whole import line of the title bar, so a second imported name broke it. Match `/import \{[^}]*\bsafeVars\b[^}]*\} from '…look\.ts'/`.
- **T7** TRIM, `tests/nudge-scope.test.js:32, 44, 52`, 3 lines, low. `await import()` of state.ts for `board` and `undo`; the file imports state.ts at its top already. Add the two names there.

Names that promise more than the body checks (keep the tests, change the name or add the check):
- `tests/desktop-small-update.test.js:79` "a small update that did not take is followed by the full installer": reads the source text only; nothing runs.
- `tests/nudge-scope.test.js:102` "…and clears it once pushed out": passes if the card is still inside the fence too.
- `tests/item-shadows.test.js` "the fence band is sunk below the underlay its cards cast onto": checks the lines' plane, its place in index.html and pointer-events, never the order of fence and shadows.
- `tests/desktop-outside.test.js` "a watched folder brings what it has not brought, once": only the comparison of two lists. The reading of the folder, where S1 is, has no unit test.

KEEP, every added or changed test read:
- tests/: agent-files, appearance (but T6), assets, bench-guard, board-folder, clean-sound, cloud-board, collage, combine, credits, csp, css-tokens, desktop-argv, desktop-atomic, desktop-main (its "one for /patch" count of 2 goes to 1 with S8), desktop-outside, desktop-recent, desktop-small-update, desktop-trust, desktop-updates, drive-shared, element-ids, example-board, files-menu, flyout, fonts, fonts-license, get-app (but T1), google-stays, grain, held-photos, icons, input, item-shadows, items, layers, layout, layout-settings, library-switch, mcp, measure, mesh-formats, mobile-bridge, mobile-shell, newer-board, nudge-scope (but T7), palette, placeholders, pur-builder (helper), settings-panel (but T3), snapshot-scale, stickers, sync, teardown (but T5), timeline, transfer, tv, tv-play, two-tabs, version (but T2), viewport-mode, wallpaper (but T4), web-route, wordmark.
- tests-browser/: board, files-menu, gestures, menus, settings, site-page, touch.touch, wallpaper. Also desktop/test/smoke.spec.ts, MbrdNamesTest, MbrdUpdateTest.

#### Covered

Every changed hunk of the text files in desktop/, mobile/, tools/, web/assets/css, save.bat, .github, tests/ and tests-browser/. desktop.bat and mobile.bat did not change. Not read: lock files, binaries, generated files, the `unicode-range` lines of fonts.css. Not run: the whole suite, the browser suite, the Java tests, the desktop smoke test, any build. No rule was looked at in a browser, so the CSS part is reading plus the name check.

## D: storage, import, mesh, optimize

### Data audit: storage, import, mesh, optimize, platform, media, sw.js

Own reading first; NEW/KNOWN marks are put in at the end, after grepping the old audit.

#### D1 bug, high, ran. storage/mbrd.ts:496 noteMarkdown() + 687 readNotes()
Every .mbrd write and read throws away a note's formatting unless the note has one exact shape
(first line all title, no blank line after it, no blank line or space at an end).
Input: a note whose first line is not a title ("hello" / "world", mono, size 1.4, centred). Pack, unpack.
Result: text "hello\nworld" becomes "# hello\nworld"; the first line is a heading, font, size,
highlight and alignment are gone. Same for: a blank line after the title (the blank lines go too), a
blank last line, a space after the title, an indented second line, a first line that is only part title.
Apps: at every reopen of the board (the file is the only copy). Web: at every board switch and open.
Why: the sidecar is a lossy copy of the text, and readNotes() lets it win even when nobody edited it.
Fix: in readNotes(), skip a sidecar that is byte for byte what noteMarkdown(item) gives for board.json's
own item (then board.json's text and rich stand). One line. A hand edit still wins.

Mark: NEW (not in the audit of 2026-12-25)

#### D2 bug, medium-low, ran, NEW. storage/zip.ts:443 lastEOCD, :546 blobEnd, :689 findEOCD
Power cut while a save appends to the board file. If the torn tail holds a stored file that is itself a zip
(.zip, .mbrd, .epub, .usdz) with its end record in the last 64 KB, the reader takes THAT end record and refuses
the whole board ("Corrupt central directory") instead of walking back to the good directory.
Ran: cut at every byte, 526 cuts failed and 209 opened. Fix: accept an end record only if its directory fits in
front of it and starts with the directory signature; else keep walking back.

#### D3 bug, high, ran, NEW. storage/storage.ts stashCurrent() (~1290), by shelveCurrent()
Web, two tabs on board A. Edit in tab 1 and switch it to B. In tab 2 (never touched) press New or switch.
Tab 2 files its old copy of A over the new one: "an hour of work" was gone from the shelf.
Fix: a tab that does not own the slot skips filing when untouched and a row exists; when touched, it files as a copy.

#### D4 bug, medium, ran, NEW. storage/library.ts:105 sweepLibrary()
Runs outside inTurn(). A board another tab files between the sweep's two reads loses its bytes; the row stays,
the board is gone. Fix: run it in inTurn().

#### D5 bug, low-medium, ran, NEW. storage/storage.ts pushOnce, storage/cloud/sync.ts ~347 pushBoard
Cloud board.json carries meta.was/wasCover, whose bytes are uploaded only while a timeline step names them. After
that, another web device reports every save as incomplete and keeps no earlier versions and sends nothing.
Fix: strip the two keys as the packer does (withoutPeaks()). Related: C6 in core.md, same keys, another effect.

#### D6 bug, high, ran in Node, not in a browser, NEW. storage/assets.ts:67 typed(), :107 holdFile(), :156 addFile()
The registry keeps the dropped File itself, a reference to the file on disk. Drop a photo from Downloads, delete
or move it there: later reads throw NotReadableError for the rest of the run. Switching boards, New, Export and
sync fail and the card goes blank; within the first 5 s, before an autosave, the bytes are lost.
Fix: register new Blob([bytes], {type}) from the bytes addFile() has already read; the same where a held photo settles.

#### D7 bug, low-medium, read only, NEW. import/drop.ts:399 heal(), :444
Dropping a missing file again heals the card but never calls markDirty(). On desktop a clean board is not written,
so the found bytes do not reach the file. Fix: markDirty() in heal().

#### D8 bug, low, read only, NEW against the audit; also N7 in app.md. import/outside.ts
`out` is never cleared after a drag out of the window, so the same file cannot be dropped back in later that run.

#### D9 bug, low-medium, read only, NEW. import/drop.ts diskFolderDraft and the budget loop
A folder inside a dropped folder passes every size question, and one unreadable file in it fails the whole folder
card. Fix: charge its files to the budget; skip a bad file.

#### D10 slow, read only, NEW. storage/cloud/sync.ts pullBoard() ~562
Pictures come down one at a time; uploads run four at once. 500 pictures at 300 ms: about 150 s against 40 (sum,
not measured). Fix: lanes(wanted, UPLOADS, ...).

#### D11 slow, read only, NEW. storage/session.ts:622 clearBoardSlot()
New board wipes the cached cut-outs of every board, so each is cut out again when it is next opened.
Fix: drop the line (clearAllData has its own). 1 line.

#### D12 slow, read only, NEW. import/packages.ts comic()
A .cbz unpacks every page, up to 320 MB, to use page one. Fix: a filter that lets in only names that sort first.

#### D13 slow, read only, NEW. import/unpack.ts contents()
Opening each folder card inside an archive unpacks the whole archive again. Fix: give readZip's `only` the prefix.

#### D14 bug, medium, ran, NEW. optimize/optimize.ts:242 runOptimize()
Optimize takes minutes and does not notice a board switch (the busy strip blocks nothing). Switch from A to B while
it runs: A is not optimised, and B, which nobody asked about, gets an "Optimize board" step, loses meta.source (its
HEIC or RAW originals) and is counted in the toast. Undo on B brings it back while the step lives.
Fix: remember the board (a board:load during the run ends it) and stop before the swaps.

#### D15 bug, medium, ran, NEW. optimize/picture.ts isAnimated()
A moving WebP with a colour profile over about 4 KB is taken for a still: ANIM is looked for in the first 4096
bytes only, and the profile stands in front of it. Ran: profile 500 bytes true, 8000 bytes false. Optimize then
freezes it, and the import bakes a still display copy. Same fault as B139 (fixed, PNG), other format.
Fix: test the animation bit, head[20] & 2, when bytes 12-15 are VP8X. Shorter than the loop.

#### D16 bug, medium, ran, NEW. mesh.ts readAccessor() / addPrimitive()
A Draco-compressed .glb (common on model sites). Its accessors have no bufferView. Small one: every vertex reads as
0,0,0 and the card is blank with no word why. Larger: "declares data it does not contain", which is untrue.
Fix: one check at the top of parseGLB(): extensionsRequired naming KHR_draco_mesh_compression or
EXT_meshopt_compression throws a MeshError that says so.

#### D17 bug, low, ran, NEW. optimize/ui.ts discardOptimizeOriginals()
Says "1 original released" and frees nothing: the history still names the file, since only the inventory's way also
calls replaceOldVersions(). Reached only by an AI app (optimize_board with discard_originals). Also a board whose
only originals are HEIC/RAW behind the picture answers "no originals". Fix: share freeThePast()'s middle part.

#### D18 hostile file, low, ran, NEW. mesh/collada.ts readMaterials()
Every material walks its effect up to four times. n materials on one effect of n nodes: 122 KB 0.1 s, 245 KB 0.5 s,
491 KB 2.1 s, so 4 MB is minutes with the window frozen. Fix: remember the colour per effect node (a Map).

#### D19 slow, low, ran, NEW. mesh/brep.ts splineSurface() at()
Each point works out every row of the control grid, though only degree+1 of them count. 100 boundary points: 10x10
31 ms, 40x40 305 ms, 100x100 1528 ms. Only in the fallback reader (the kernel missing, failed or over 120 s).
Fix: loop over the rows in span().

#### D20 tests, NEW. tests/optimize-empty.test.js, optimize-plan, optimize-dialog
No test calls runOptimize(). optimize-empty writes its own copy of the removal lines and tests that, so breaking the
real ones fails nothing. D14 lived there. Fix: call runOptimize() (it runs in Node; the encoders answer null).

#### D21 slop, low, NEW. import/fill.ts and optimize/optimize.ts pool(), storage/zip.ts lanes()
Three copies of one helper. Keep one in util.ts, about 14 lines can go.

#### D22 small, low, read only, NEW. mesh.ts parseSTL(), mesh/fbx.ts assemble()
A binary STL with bytes after its last facet is "no facets" (ran). An FBX geometry used by several models is drawn
once, at the last one (parent map holds one owner).

#### Suspicions, read only, not counted
- session.ts clearAllData(): another open tab's next autosave writes its board back after "Delete it all".
- storage.ts takeThumb(): a switch while the picture is made can file it under the new board for a while.
- cloud/sync.ts pushBoard(): `seen` is read by a listing after the upload, so another device's write in between
  counts as ours. Asking for modifiedTime in the upload's own reply closes it.

#### Coverage
Read in full: storage/ all 15 files; storage/cloud/ all 6; import/ all hand-written files (tiff-worker.js and
heif-worker.js too); mesh.ts; mesh/ all 15 files; optimize/ all 9; platform/ all 4; media/transport.ts;
web/sw.js.
Tests: read about six files in part; the rest only scanned by script for tests with no assert (all hits use a helper
that asserts). Not looked at one by one.
Nothing was checked in a browser, on Android or in Electron.

## C: canvas and core

### Core audit, second pass (canvas, arrange, commands, perf, top-level js)

Marks (NEW / KNOWN) are filled in at the end. Scripts: J:\cache\temp\audit-core.

#### Bugs

C1 | bug | sticky.ts:42, fences.ts:58, timeline.ts:210 restore() | high | ran (a.mjs)
Going to another point on the Timeline (goTo, undo after a reload, a cloud combine) puts cards back but the
"stuck to" and "in fence" memos keep the later answer. Steps: note on photo A, drag to photo B, go back one step:
note lies on A, but dragging B carries it and dragging A does not; the wrong host is then saved (meta.stuckTo).
Fence form: card moved into a rolled-up fence, go back: the card is hidden though it stands elsewhere.
Fix: when a replay changes a card's place, forget its memos (restick + refence from settle(), which layout.ts injects).

C2 | bug | state.ts:580 retypeItem swap(), trash.ts:98 swapItem() | medium | ran (a.mjs)
Both find the card by object identity. layCombined() replaces every item object but keeps the undo stack.
Steps: turn a note into a file (or Keep this frame), let another device's edits combine in, Undo twice: the second
undo says it ran and changes nothing. Fix: find by id.

C3 | bug, data loss | trash.ts:401 | high | ran (a.mjs)
emptyTrash() keeps the bytes other levels' cards name but not what their history names. Steps: Put in a new board,
go in, delete the picture, empty the bin, come out, Undo: the picture card comes back with no file.
Fix: also keep timelineHashes(doc.timeline ?? null) (docsHashes() already gathers all three).

C4 | bug, data loss | timeline.ts:1035 stepBack/stepForward, :1144 labels | medium | ran (a.mjs)
Every Timeline control stands down when the history is stale, Undo does not. A stale board (see C6 for how common
that is) offers Undo and replays the old ledger over it: a card the ledger never saw is gone, redo does not bring it back.
Fix: stale guard in stepBack/stepForward and the two labels.

C5 | bug | timeline.ts:401 absorbDrift() through serializeTimeline() | high | ran (b.mjs)
A save while a card is being dragged takes the half-way place for "drift" and writes it into every stored past.
Steps: A 0 -> 100, B moved, A 100 -> 200 with a save during the drag; Timeline step 0 shows A at 100, not 0. Saved.

C6 | bug | storage/mbrd.ts:545 withoutPeaks() against board-schema.ts:481 docFingerprint | high | ran (b.mjs)
The fingerprint is taken before the packer strips meta.peaks/was/wasCover. A board with an optimised picture (was), or
audio whose peaks are not the last meta key, reopens from its file as stale: the Timeline is locked for good.
Fix: leave those three keys out in docFingerprint().

##### C5, more
- Nothing guards the autosave against a live gesture: `storage/session.ts` arms a timer on 'history' (up to 5 s after the save before) and a 20 s interval, and a drag's own `geom` events mark the board unsaved. Moving two cards within about 5 s is enough.

##### C7 - perf, high - canvas/items.ts:361-365 (paintFilter on every 'item') - ran in the browser
- Every 'item' event runs paintFilter() -> markAll() over all mounted cards and refreshRings() over the whole selection, with no tag filter up. A command on N picked cards sends N events: N x N work.
- Measured (headless Edge, desktop PC, stickers, all on screen, Ctrl+A then `mbrd.cmds.toggleAnchor()` / `tagSelection('blue')`): 100 cards 80 / 64 ms, 300 cards 533 / 481 ms, 500 cards 1563 / 1276 ms, all blocking.
- Fix: return at once from paintFilter() when `tagFilter` is empty and nothing is dimmed; with a filter, mark only the id of the event. Same shape as paintRolled(), which has the early way out.

##### C8 - bug, low - canvas/input.ts endPointer() - read only
- A `pointercancel` (the system taking the touch away) lands the move, and with a board card armed under it, sends the cards into that board. Fix: abort instead, or at least no dropIntoBoard on a cancel.

##### C9 - bug, high - canvas/notes.ts:883 (finish(discard)) - ran in the browser
- Write a note "hello". Double-click it, type " JUNK", press Cancel (or Escape). Board data: "hello". Card on the board: "hello JUNK". The column was edited in place and nothing draws it again.
- The next edit reads the column, so opening it again and pressing Save stores the words that were cancelled.
- Fix: on discard of a note that stays, put the note's own lines back in the column (rebuild, `bus.emit('item', id)` after the card is home).

##### C10 - bug, high - canvas/transport.ts:137 + canvas/playlist-queue.ts:190 - ran in the browser
- The play button of an audio card does nothing after a jump on the Timeline (or an undo after a reload). Steps: add two tracks, move the card of one, click an earlier mark on the Timeline, press play: every <audio> stays paused. Control run without the jump: it plays.
- A replay gives the board new item objects. redrawChanged() keeps the card when its face is the same, so the button still holds the old object, and `queueItems.indexOf(item)` is -1. `ownerOf(el) === item` fails the same way.
- Fix: find by id in playTrack() and playerFor(), and update the owner.

##### C11 - bug, medium - canvas/playlist-queue.ts:114 (queueRefused) - ran in the browser
- The skip over a track the browser cannot play only works for a track with no card on screen. A card's <audio> has failed at mount, so no second 'error' comes. Queue: a.wav, b.mp3 (broken), c.wav, all on screen. Play a, press Next: toast "Could not play this file", the queue stops on b, and a goes on sounding while the bar says b.
- Fix: in startCurrent(), treat `el.error` (code 3 or 4) as refused before play(); pause the element before.

##### C12 - bug, medium - canvas/hires.ts:59 - ran in the browser
- The sharp original of a zoomed-in photo is not asked for when the count of children in #world is the same as at the last sweep. Zoomed in, a pan mounts one card and drops another, so this is common. Ran at 500%, 2x screen, nine 3000px photos, going from one to the next: 4 of 9 stayed on the 1024px copy for good (p4, p6, p7, p8).
- Fix: when the view has settled always sweep (it is one query); keep the count test for the mid-gesture frames only.

##### Perf numbers (Node, 500 / 2000 / 5000 cards)
visualStackOrder 0.26/0.60/2.56 ms on every drag frame though z cannot change (items.ts:323-330); one move commit 3.1/8.3/22.6 ms (2-3 whole-board snapshots, and a held arrow key makes one per repeat); serializeBoard 6/15/32 ms per autosave; timelineBytes 4.8/18/50 ms per step while the Timeline is open.

##### C13 - perf, low (Drawing sits behind the Debug switch) - canvas/pen.ts:262 with canvas/strokes.ts:341 - ran in Node
- The eraser unpacks every stroke's stored points again for every step of every pointer move. A drawing of 100 strokes of 150 points, 7 steps in one move: 43-50 ms on this PC.
- Fix: unpack each drawing's strokes once per erase() call and hand touches() the points. About seven times less; keeping them for the whole press ends it.

##### C14 - perf, low - canvas/web.ts:915 nearestSeg() - curve sum ran in Node
- Every pointer move over bare board works out the full curve of every connection: 1 ms at 200, 2.3-3.8 ms at 1000, before the distance tests. Fix: skip a line whose ends' box, padded by the curve's reach, is not near the pointer.

##### C15 - bug, low - commands/item-meta.ts demosaic() - read only
- Says "Demosaiced" also when the board was changed during the wait and nothing was changed.

##### C16 - bug, low - commands/boards.ts leaveTo() - read only
- Waits for the board's picture between levels; a board opened meanwhile can be walked instead. Not reproduced.

##### Slop
- No unused export in this area (own search over web, tests, tools, desktop, mobile). hasRenderer, resetConsent, resetWheelKind are for tests only, about 10 lines. Comments cut in half by an old edit: timeline.ts about 577, board-schema.ts:316.
- Tests: no test without a check found. Those with no assert of their own use a helper, or fail by throwing.

##### Marks (audits of 2026-12-23 and 2026-12-25 and the other notes here, searched after my own reading)
- NEW: C1 to C16. C3 sits in the function B179 fixed: that fix kept fonts and wallpapers, not the other levels' history. C6 has the same cause as D5 in data.md, another effect.
- DECLINED before, dropped: restacking on each drag frame (row 11), whole-board copies per edit (row 7), rereading the history per autosave (row 13). My numbers above do not show those reasons wrong at the sizes they were judged at.

##### Coverage
- Read in full, web/assets/js: history, state, board-model, board-store, board-tree, clipboard, timeline, trash, board-schema, fences, sticky, layout, connections, combine, onboarding, tour-model, merge, stacking, tv, geometry, commands, main, web-route, web-graph, util, consent, errors, quality, measure, image-header, mesh, bytes, color, colour-words, controls, crypto, layout-settings, notify, page, prefs, style-tile, vendor-globals; all of arrange/, commands/, canvas/ and perf/.
- Skimmed: tests of these modules (by script, not read), storage/mbrd.ts, session.ts, storage.ts (parts, outside this scope).
- Not opened: version.js (stamped).
- Not tried: a real phone, touch, Firefox, the desktop app.

## U: ui a to l, the editor

### ui/ files a to l, and ui/editor/ (read on 2026-12-29)

Everything below was found before opening the 2026-12-25 audit, then looked up in it and in the other notes here.
All are NEW unless marked. "Ran" = shown by a script in `J:\cache\temp\audit-ui1` (expendable).
Paths are under `web/assets/js/`.

#### High

**U1. BUG, lost work. Cut and paste in a screenplay ruins it.** `ui/editor/view.ts:800-807` (pasteText). NEW, ran.
- Steps: open a .fountain file, select from a scene heading down to a line of dialogue, Ctrl+X, Ctrl+V in the same place.
- Wrong: every line comes back as one kind, that of the line it was pasted in. The file is then saved as
  `INT. OLD HOUSE - DAY`, `.John walks in.`, `.JOHN SMITH`, `.(quietly)`, `.Hello there friend.`: action, name and
  dialogue are all forced scene headings, and the blank lines are gone. Pasted under an action line, the heading is
  saved as `!INT. OLD HOUSE - DAY` and the rest as action. Pasting scenes from another program does the same. Undo helps only
  while the file is open.
- Cause: a screenplay counts as `plain`, so the text goes in with insertText(), which keeps the kind of the line it is in.
- Fix: when `screen` and the text has a line break, `insertBlocks(doc, a, z, parseFountain(text).blocks)`. About 2 lines.

**U2. BUG, lost work. Three presses of Escape throw away an edit.** `ui/darkroom.ts:178-182`, `ui/cut-editor.ts:274`.
NEW. The browser half ran in headless Edge on a bare page with the same two dialogs; the app itself was not opened.
- Steps: Edit picture, move a slider, press Escape three times (or draw in the cut-out editor and do the same).
- Wrong: first Escape asks whether to throw the changes away, second closes the question (keep), third closes the editor
  with the changes gone and no question. Edge's log: `can be stopped: true | question closed | can be stopped: false | EDITOR CLOSED`.
  Chrome and Edge let a page refuse a dialog's `cancel` only once per click or key, and Escape does not count as one.
- `ui/viewer.ts:283-291` already knows this and takes Escape at keydown.
- Fix: the same in these two: on keydown Escape, preventDefault() and leave(). Keep `cancel` for Android's Back.

**U3. BUG, damages the file. Editing one item of a nested list moves the items after it.** `ui/editor/markdown.ts:300-323`.
NEW, ran.
- Input: `- a` / `    - b` / `        - c` / `        - d` / `    - e` (four spaces a level, a common habit).
  Type one letter in `b`.
- Wrong: `b` is written with 2 spaces while the untouched lines keep 4 and 8. Opened again, `e` is a child of `b` (level 2, was 1).
  Typing in `c` makes `d` a child of `c`.
- Fix: when the block has its original line, keep that line's own indent (and marker) if its depth has not changed; for a
  new item take the indent of the last sibling at that depth. The test at `tests/editor-model.test.js:28` only has 2-space lists.

**U4. BUG, damages the file. A code block inside a list item is broken by any edit of that item.**
`ui/editor/markdown.ts:178-193`. NEW, ran.
- Input: `- Run this:` / `  ```sh` / `  npm test` / `  ``` `. Type one letter at the end of the item.
- Wrong: the file becomes `` - Run this: / `sh / npm test / `Z ``: the fences are gone and the indentation inside the code too.
  The parser takes the fence lines as words of the item.
- Only when the fence follows directly, with no blank line. With a blank line the block is its own and survives.
- Fix: stop the item at a fence line and keep the fenced lines as a raw block.

#### Medium

**U5. BUG. Copying one word from a heading, list, quote or code block copies the block's marks too.**
`ui/editor/view.ts:815-828`, `ui/editor/model.ts:447` (sliceDoc). NEW, ran.
- `big` from `# Hello big world` puts `# big` on the clipboard; an item's word gives `- item`; a word of code gives it with
  fences; `HOUSE` from a scene heading gives `.HOUSE`, `JOHN` gives a blank line and `@JOHN`.
- Pasted in the middle of a paragraph it splits the paragraph in three. Cut a word in a heading and paste it straight back: three
  headings. In another program the marks are pasted as text.
- Fix: in selected(), when both ends are in one block and not all of it is selected, slice it as a plain paragraph.
  `tests/editor-model.test.js:327` only covers a slice over several blocks, and stays right.

**U6. BUG. On the Mobile layout, stepping through the Timeline leaves the old words and pictures on the wall.**
`ui/feed.ts:357` (render) and ensureTile() `:1074-1088`. NEW (what is left of A41, which fixed only the `item` event). Read only.
- Steps: Mobile layout, edit a note's text or a photo, open the Timeline, go back before the edit.
- Wrong: the tile on screen still shows the new text until it scrolls well out of sight. The Timeline sends `items` with no list
  (`timeline.ts:1008`). The canvas redraws changed cards for exactly this (`canvas/items.ts:317`, redrawChanged()); the Feed
  only points the old tile at the new item.
- Fix: in ensureTile(), when `!t.video && t.drawn !== drawnOf(s.item)`, drop the tile and build it. One line.

**U7. BUG. The document viewer leaves words out of Word files without saying so.** `ui/documents.ts:207-214, 262-276`. NEW, read only.
- A tracked insertion (`w:ins`) and an inline content control (`w:sdt`) are skipped inside a paragraph, and a block `w:sdt`
  (cover page, table of contents, form fields) is skipped in the body: only `w:p`, `w:tbl`, `w:r` and `w:hyperlink` are read.
- Steps: in Word turn on Track Changes, type a sentence, save, open on the board. The sentence is missing.
- Fix: walk into `ins`, `sdt`/`sdtContent` and `smartTag` as if they were not there. One small helper for both loops.

**U8. BUG. The rest of a big table is missing with no word about it.** `ui/documents.ts:151-178`, used by 339-348, 602-614 and delimited().
NEW, counted in Node (the reader itself needs a page).
- A CSV of 5,000 rows by 10 columns has 50,000 cells; 40,000 are drawn, so the last 1,000 rows are not there and nothing says so.
  "The rest of this workbook is too large to show here" appears only when another sheet follows.
- Fix: say it in tableOf()'s wrap when the cells run out, with cutShort(), which exists.

**U9. BUG. A decimal comma sets the wrong scale.** `ui/board-actions.ts:292`. NEW, ran in the head: `parseFloat('31,5')` is 31.
- Steps: Set the scale, type `31,5`. Wrong: 31 is used, silently, for the whole board. Most of Europe writes it so.
- Fix: `parseFloat(answer.replace(',', '.'))`.

**U10. BUG. The colour picker throws away a hex without `#`.** `ui/color-picker.ts:45-50`. NEW, read only (one regular expression).
- Steps: Add a colour, paste `FF8800` (how Figma copies it), press Enter. Wrong: the colour that was there before is added.
- Fix: put a `#` in front when it is missing, one line in hexToHsv().

#### Low

**U11. SLOW. After a picture export the page keeps each card's whole stylesheet.** `ui/capture.ts:348-385`. NEW, size measured, memory not.
- Up to 400 decoded pictures stay until the board changes. Each address is about 640 KB before fonts and the card's own picture
  (all 29 sheets are in it), so 400 cards are about 250 MB of text alone. A second export of the same board is the only use.
- Fix: empty the cache when an export ends, or keep far fewer.

**U12. BUG. A character's name with no dialogue yet is an action line after reopening.** `ui/editor/fountain.ts` (lineOf, 'character').
NEW, ran. `JOHN` with an empty dialogue line is saved as `JOHN` and reads back as action. Leave right after typing a name to see it.
- Fix: do not count an empty dialogue line as what follows, so the name is written `@JOHN`.

**U13. SLOW. Backspace cuts the whole line into characters each time.** `ui/editor/view.ts:592-604`. NEW, ran.
- 6 ms on a 50 KB line, 25 ms on 200 KB (the size up to which a file opens without asking), 140 ms on 1 MB. A one-line .json or .txt.
- Fix: cut out about 64 characters round the caret first.

**U14. BUG, rare. Two font loads at once.** `ui/fonts.ts:653-694`. NEW, read only.
- `board:load` and `layout` each start syncFonts(). While a face is loading, the second run sees it as missing and loads it again;
  only the last one is remembered, so the first stays in the page after its board is closed. A slow run for the
  board before can also add its faces to the new board's page.
- Fix: run them one after another, as addFontFiles() does with its queue.

**U15. BUG, rare. Word tables, slides and OpenDocument text run words together.** `ui/documents.ts:346, 376, 582, 609`. NEW, read only.
- Two paragraphs in one table cell, or a line break in a slide's text, come out as `onetwo`. In an .odt line breaks,
  tabs and runs of spaces are lost, because textContent does not see `text:line-break`, `text:tab` and `text:s`.
- Fix: one text reader that writes a space or line break for those.

**U16. BUG, small. Save does nothing for 30 seconds after a Save, on the web.** `ui/board-actions.ts:98-99`. NEW, read only.
- Save, change something, Ctrl+S: nothing happens and nothing is said. The autosave still writes it, so nothing is lost.
- Fix: end the wait when the board is changed.

**U17. SLOP. The Feed lays itself out twice for one `lens` event.** `ui/feed.ts:356`: render() already ends in scheduleLayout(). NEW, read only.
Both are folded into one frame, so it costs nothing. The comment at 420 says scrolling is held to once a frame; scheduleCull() `:1331`
runs at once on the second event of a frame. Fix: drop the second call and the words. 1 line.

**U18. SLOP. Exports nobody imports.** `canCapture` (capture.ts), `CollageHost` (collage.ts), `Vision` (colour-vision.ts),
`CutHost` (cutout-box.ts), `ModalOptions` (dialog.ts), `Para` and `sameMarks` (editor/model.ts), `Holder` (inventory.ts). NEW, ran (searched app,
tests, tools, desktop, mobile). They are used in their own file: only the word `export` can go. `emptyDoc` (editor/model.ts) is used by a test only.

#### Checked and not a problem

- Drawer keeps the restored title card: no, restoreTitleCard() sends `trash`.
- Cut-out editor's stroke left running when the button is let go outside: no, zoom-pan.ts holds the pointer.
- Deleting a board that was opened again while Undo is up: deleteLibraryBoard() refuses the open one.
- Feed asking for photo facts for ever: a photo that cannot be read gets a stand-in answer.
- Link properties making two undo steps: the comment says it is meant.
- The hidden game: its only board writes are the finished card and the song, both through addItems(), and it leaves on `board:load`.
- Markdown round trip with maths, tables, HTML, footnotes, callouts, wiki links, front matter: unchanged, and one edit stays local.

#### Coverage

Read in full: every file in `ui/` from app-icon.ts to look.ts, and all five of `ui/editor/` (fountain, markdown, model, view, vomit).

Searched only: ui/clean/ (7 files, for writes to the board), tests/editor-model.test.js, tests/documents.test.js.
Not reached: the other tests of these files, so "tests that cannot fail" was not looked at here. Nothing was opened in the app.

## V: ui m to z, desktop, mobile

### ui m-z, desktop, mobile: second read (2026-12-29)

Working notes, written while reading. All "read only" unless it says "ran".

- V1 bug, medium. desktop/main.ts:1399 (showDocument) + 269, 273, 1284, 1295, 1300; page storage/storage.ts:557, 1453. A window goes on claiming the board it left: `shell.path` is set only for a non-empty path. Steps: open board Trip; Ctrl+N (blank, no file); Ctrl+Shift+N; in window 2 open Trip. Wrong: window 1, showing a blank board, comes forward and Trip does not open; rename/delete/move say it is open in another window. Ctrl+R on the blank board brings Trip back. Fix: `showing()`/`others` go by the last reported document; keep `shell.path` for crash/reload only.
- V2 bug, medium. desktop/main.ts:360-372, 676-693, 713-719. Closing a window whose page has crashed, or "Quit" on "The board keeps stopping", waits the full 60 s: a crashed WebContents is not `isDestroyed()`. Fix: stand aside on `board.isCrashed()`, and settle the flush on `render-process-gone`.
- V3 bug + slowness, medium. desktop/watched.ts:118-155 + ui/watched.ts:58-77. An empty or unreadable file (0 bytes, locked, >2 GB) in a watched folder answers `later = true` for ever.
- V4 bug, low-medium. desktop/outside.ts:166-174 + ui/outside.ts:55-66. "Save it there again" cannot work: hash is taken before the page has the file.
- V5 bug/privacy, low-medium, to check. main.ts:1266 relaunch flushes the other windows after "Clear everything" wiped the stores.
- V6 low. desktop/backups.mts:55-61 copy keeps the source's mtime (to run).
- V7 low. A kill during a backup copy leaves rubbish (Android) / a torn .mbrd listed as a version (desktop).
- V8 low-medium. mobile/bridge/files.ts pickImport: one unreadable file loses the whole pick.
- V9 low. desktop/native/decode.ts:29 no orientation.
- V10 low. desktop ffmpeg transcode: scale and odd width.
- V11 low. main.ts 551, 1168: a file handed over by Windows during a reload is lost.
- V12 low. desktop/boards.ts:227 rename has no retry, moveTo has.
- V13 low. mcp-link.ts readAll vouches a path before the yes.
- V14 low. MbrdUpdate.check: an older downloaded update hides a newer one.
- V15 to check. mcp-cards.ts: board change during an awaited import.
- V16 low. ui/mcp.ts run(): every step made while a tool runs is marked as the AI's, a person's own edits included, so `undo` takes them back without asking.
- V17 low. ui/mcp.ts optimize_board/cloud stop: their own question has no time limit and does not hear a cancel, and calls run one at a time, so one unanswered question holds every later call.
- V18 bug, low-medium. ui/web-update.ts:113-127: `reloadWhenReady` is never put back. Steps (web): open a board from a newer mbrd, press Check for updates, get "up to date"; go on working in that tab; the next version the 15-minute check finds reloads the page at once, mid-work, instead of at a pause. Fix: clear it when the check finds nothing (or fails).
- V19 bug, low-medium. ui/playlist.ts:915: renaming a song that has a title tag writes meta and calls markDirty() only: no undo step (an untagged song's rename has one), and the now-playing bar's words (ui/nowplaying.ts:show, set only when the track changes) and Feed tile keep the old name.
- V20 low. ui/playlist.ts ensureTrackMeta/takeDuration: a tag read that ends after the board changed calls markDirty() on, and puts the cover in the assets of, the next board.
- V21 bug, medium-low. ui/search.ts:124: Ctrl+K is not guarded by boardHasKeys() as Ctrl+F is. With a dialog open (viewer, document editor, any question) Find opens in the inert page under it, takes no focus, and its capture listener then eats Escape, Enter and the up/down arrows. Steps: open a .md card to edit, Ctrl+K, press Enter. Wrong: no new line; arrows dead until a click or Escape.
- V22 bug, low-medium. canvas/input.ts:2417 + ui/panel.ts:paintControl: a sidebar checkbox or slider keeps the focus after a click and counts as "typing", so Ctrl+Z, Delete, S, arrows do nothing after ticking one; and paintControl() will not repaint the focused tick, so an undo that reaches the board another way (desktop menu, AI) leaves a wrong tick.
- V23 bug, medium-low. ui/tour-edit.ts:paint/captionField: the caption is stored on `change`, which redraws the whole bar. (a) type a caption, press Take the tour/Add stop/another chip once: the press moves focus, `change` redraws the bar under it, the click is lost. (b) type a caption, press a card on the board: `selection` redraws first, with the old words.
- V24 low. ui/tour-edit.ts:chip/chipEntries -> tour.ts:previewStop(i): the index is board.tour's, stops() has the stops with nothing to show left out (a note later stuck on a photo), so every later chip shows the stop after it.
- V25 low. ui/voice-note.ts:88: "Keep it" and the add after encoding go to whatever board is open then.

- V26 bug, low-medium, ran. ui/markdown.ts listAt: a line that is not a list marker is always joined to the item above. A code block inside or right after a list, a heading, a quote or a --- right after a list are flattened into one line ("Install: ```bash npm i npm start ```"). Only the view: the editor's round trip keeps the text. Fix: end the item at opensBlock(), and collect an indented block for blocks().
- V27 bug, low, ran. ui/markdown.ts blocks(), `if (!para.length) { i++; continue; }`: a line starting with an unclosed `$$`, a line of ===, and words behind more than 64 `>` disappear from the view. Fix: take the first line into para unconditionally.
- V28 low. ui/viewer.ts:120 saveEdit: a failed save is only written to the console; the text typed is lost at close. editDocument's failed read leaves "Opening it...".
- V29 dead, ran as a search. pickImport on every layer: FilesPort (platform.ts:100, 455), electron.ts:34, 304, preload.ts:31, main.ts:1215, files.ts:154, mobile/bridge/files.ts:40 + mbrd-bridge.ts:55, MbrdFiles.java:470. No page code calls it; adding is import/drop.ts's own input. tests/desktop-trust, platform, fake-desktop only stub or read it.
- V30 slowness, low, ran. ui/markdown.ts inline: openers with no closer are quadratic: 24 KB of "*a " 0.29 s, 40 KB of "![a](" 1.4 s. Only hostile files.

#### Marks (after the other files were searched)
V1 KNOWN-OPEN (S4 rest.md). V3 KNOWN-OPEN (S1 rest.md); new here: 20 such files block every later file, ran. V5 KNOWN-OPEN as the web's other tab (data.md); the desktop path is the new half. V16 KNOWN-OPEN (N8 app.md). V15's holding() KNOWN-OPEN (N15). V8 moot: see V29. V9 withdrawn except TIFF (HEIC is turned by the decoder; a TIFF with orientation 6 came out unturned, ran). V6 ran: second copy one minute after the first. All others NEW.

#### Coverage
Read in full: every ui file m to z (wallpaper-photos and -phone are generated tables: read as data, only in part); all hand-written desktop code; mobile/bridge; the 22 Java files; manifest, gradle.
Not read: chrome/titlebar.css, desktop/test/smoke.spec.ts, playwright and ts configs, Java unit tests, mobile/tools. mobile/bridge/boards.ts lines 36-44 not seen. The tests of the ui modules were searched, not read.

Late: V10 ran. The desktop's own ffmpeg arguments on a 641x360 clip fail with "width not divisible by 2", so Optimize silently leaves every clip of odd width under 1600 as it was. Fix: `scale='trunc(min(EDGE,iw)/2)*2':-2`. mobile/bridge/boards.ts 36-44 is read now too.

## Slow tools

### Slow tools and compute, 25 to 29 December 2026

Read only: nothing was changed. Covers 2026-12-25 07:38 to 2026-12-29 14:38 (+0100 in the logs' own times), 4.3 days,
12,555 tool calls. "Before" is 2026-12-20 03:10 to 2026-12-25 07:38, 5.2 days, 20,446 calls. A week is 4.3 days x 1.63.

**How it was counted.** Each call id once, start to result. A call's true start (`call-started`) was used where the log
has one. For the others, the time spent queueing behind an earlier call in the same reply was taken off. Overlaps inside
one chat count once; each helper agent is its own chat. A command that chains several steps goes to one kind, so the
split between kinds is approximate. The scripts are in `J:\cache\temp\toolaudit`.

#### 1. Where the time went

**20.9 hours** of waiting on tools. Counted across all chats at once, some tool was running for 14.4 hours of the clock.

| kind | calls | median | hours |
| --- | --- | --- | --- |
| own scripts: filming, pictures, measuring in a browser | 895 | 20.2 s | 8.75 |
| waiting loops and sleeps | 81 | 81.9 s | 2.91 |
| phone and adb | 391 | 7.7 s | 1.73 |
| full test suite | 242 | 16.9 s | 1.57 |
| other shell (reading, searching) | 2,325 | 0.5 s | 1.34 |
| desktop app, portable and installer builds | 169 | 2.8 s | 0.97 |
| browser suite | 86 | 23.9 s | 0.68 |
| single tests | 173 | 6.7 s | 0.56 |
| save.bat (some are trial runs in throwaway copies) | 151 | 4.0 s | 0.46 |
| python and ffmpeg | 192 | 1.9 s | 0.43 |
| Read, Edit, Write, Grep | 6,617 | 0.0 s | 0.42 |
| git | 478 | 0.7 s | 0.33 |
| typecheck on its own | 93 | 6.8 s | 0.24 |
| GPU jobs | 20 | 16.1 s | 0.17 |
| web, network, installs | 240 | 0.5 to 2.3 s | 0.21 |
| build, lint, other tools | 290 | 0 to 2.5 s | 0.11 |

Left out: 57 questions to the maintainer (8.7 h), 44 helper-agent calls (7.0 h, their own tools are counted), 31
permission prompts (6.4 h, most of it two long absences). 11 more prompts have no true start time; with 3 calls that ran
far past their own limit they hold 0.9 h that cannot be split, so it is also left out.

Memory: no real out-of-memory error in this period. All 9 matches are our own words about one (patch notes, code).

#### 2. Did the three fixes work?

| | before | after | verdict |
| --- | --- | --- | --- |
| foreground calls over a minute | 539 of 5,510 (9.8%), 25.9 h | 267 of 5,406 (4.9%), 9.9 h | half as many, but the work also changed: 330 of the 540 were on one day of speed measuring |
| calls sent to the background | 77 | 46 | **not followed** |
| long calls that chain 3 or more steps | 463 of 540 | 245 of 273 | **not followed** (86%, then 90%) |
| full suite runs / within 3 minutes of the last in the same chat | 253 / 100 | 283 / 103 | **no change**. There were 141 commits, so 2 runs a commit |
| suite, its own time | 19.8 s | 13.5 s | faster |
| typecheck alone, median | 10.1 s (21 runs) | 6.7 s (21 runs) | the cache does little, see below |

(The rows with 540 and 273 count a few calls the 0.9 h above leaves out.) 260 of the long calls are in chats that began after the rule was
written, so old chats are not the reason. 147 of those 260 are in helper agents, which have no other work to do meanwhile.

**The typecheck cache only helps when nothing changed.** Measured on a quiet PC, in a copy:

| | time |
| --- | --- |
| no cache | 5.1 to 5.4 s |
| nothing changed | 1.25 to 1.4 s |
| one comment added to `state.ts` | 5.3 s |
| one unused constant added inside `wallpaper.ts` | 5.2 s |
| the same edits with `assumeChangesOnlyAffectDirectDependencies` | 1.5 to 1.6 s |

The 1.4 s in the 25 December audit was the nothing-changed case.

Why the suite was run again within 3 minutes (103 times): 59 after a pass, with something changed; 27 after a failure,
with a change; 9 after a failure with nothing changed, mostly to see the message that a filter had cut; 8 after a pass
with nothing changed.

#### 3. What costs most, and why

**Own browser scripts, 8.75 h.** Nearly all are written for one job, so there is no one slow script. The largest:
trailer filming (`shots.mjs`, 57 runs, 41 min), comparing two versions (`ui-pairs`, 1.66 h), measuring the TV clip
(1.96 h), the redesign pictures (0.89 h).

- *Fixed sleeps.* `J:\cache\temp\ui-pairs\shot.mjs` starts two browsers for every picture and then sleeps 1.2 + 3.5 +
  2.5 + 0.7 = 7.9 s for each one that opens a board. It shot 568 pairs for the 305 files in its results folder, about
  10 s each. The commands themselves hold 1,045 more fixed waits, 1,580 s if each ran once.
- *Everything is written again each time.* 267 commands in 31 chats start a browser by hand (0.6 h just writing them),
  and 112 commands in 22 chats carry their own "wait until the splash is gone".
- *The filming itself is not wasteful.* It draws 1/60 s steps on the graphics card, 844 frames in 92 s. The step to
  save is filming the same shot fewer times.

**Waiting loops, 2.91 h.** 64 of 81 wait for a file that our own background job writes. 2.37 h is one session (26
December, the TV clip): several helpers measured at once and took turns with a lock folder, so each waited for the
others. 25 calls are a plain `sleep` of 10 s or more (0.56 h).

**The 2-minute limit, 1.29 h.** 28 calls blocked the chat until their limit and only then moved to the background.
19 of them set no limit, so they stood for the default 120 s.

**Phone, 1.73 h.** The commands hold 743 fixed sleeps, 1,661 s if each ran once, about a quarter of the time.

**Full suite, 1.57 h.** About 14 s a run now. The cost is the number of runs and the red runs that mean nothing (below).

**save.bat is fine:** 70 real commits, median 3.9 s, 9 minutes in all. The long ones are rehearsals in copies.
The browser suite is fine too: 76 tests in 1.6 min.

#### 4. Failures that came back

392 calls ended in an error.

| pattern | count | example | fix |
| --- | --- | --- | --- |
| the permission check gives no verdict because the rtk hook rewrote the command; other calls in the same reply fail with it | 107 calls, 76 replies, 33 chats, 18.6 min. Before: 107 as well | "a hook changed this call's input after auto mode reviewed it" | turn off the rtk hook, or stop it rewriting |
| Playwright 1.63 wants browser build 1243, the disk has 1228 (WebKit too: wants 2359, has 2311) | 30 calls in 21 chats. 257 commands in 29 chats name a browser by hand | "Executable doesn't exist at J:\cache\ms-playwright\chromium_headless_shell-1243" | install the matching browsers once |
| a click waits out Playwright's 30 s default on something hidden, mostly in the closed sidebar | 34 of 62 timeouts were 30 s, 18 chats, at least 26 min for all 62 | "locator.click: Timeout 30000ms exceeded", "element is not visible" | a shared helper with an 8 s limit |
| red suite runs where only known noise failed | 18 of 51 red runs | next table | three small changes |
| working round rtk's output (`command grep`, `rtk proxy`) | 117 commands in 7 chats | | the same as the first row |
| reading a file that is not there | 23 | "File does not exist" | none worth it, 0 s each |
| old text not found when editing | 7 | "String to replace not found in file" | none worth it |
| missing module | 9 | "No module named 'fontTools'" | none worth it |

Shell quoting was not a pattern: no "unexpected EOF" or "syntax error" from Bash. No call ended on an index.lock.

The noise in the suite:

| test | red | cause |
| --- | --- | --- |
| "the policy staged for Android is the one in _headers" (`tests/csp.test.js:383`) | 14 in 8 chats, all on 25 and 26 December | compares a git-ignored file that only a phone build refreshes. `web/_headers` changed 10 times since 20 December |
| "web/404.html is index.html, byte for byte" | 13 in 7 chats | save.bat remakes the copy, the tests run before it |
| "STEP colours of many items over one big shell" (`tests/mesh-limits.test.js:125`) | 6 in 4 chats | a 5 s limit on clock time. Alone it takes 0.56 s; the logs show 5.1 to 11.6 s while films were running |
| "the slot freed with work done here" (`tests/two-tabs.test.js`) | 11 in 6 chats | **already fixed** on 28 December 18:59 (wait raised to 200 ms). No failure since; here it passed 10 of 10 alone and 36 of 36 with twelve at once |

#### 5. Proposed fixes

Hours are a week at this pace. "Measured" means counted in the logs; "estimate" is my share of a measured total.

| # | file and change | won per week | risk | how sure |
| --- | --- | --- | --- | --- |
| 1 | New `tools/shot.mjs`, about 40 lines: start the browser on disk, open the app, wait for the splash and the cards by condition, open a panel, 8 s limit. One line in `CLAUDE.md`: own browser scripts import it, never a fixed sleep over 0.5 s | about 1 h (estimate: half of the 1.0 h of writing, 0.7 h of written waits, 0.7 h of timeouts) | low | medium |
| 2 | `CLAUDE.md`, replace the background rule: "Set `run_in_background` for anything that films, measures or builds an installer. Never wait for it with `sleep` or a loop: its end is announced. One agent does all the measuring, so nobody queues for the PC." | 0.5 to 1.5 h (estimate, from 4.7 h of loops and 2.1 h of calls that hit their limit) | low | low: the present rule was not followed |
| 3 | `~/.claude/settings.json`: remove the `rtk hook claude` hook, or first try `exclude_commands` in rtk's `config.toml` for the reading commands | 0.5 h (measured) | medium: longer outputs use more tokens | high for the cause, not tried |
| 4 | Install the browsers Playwright asks for: `npx playwright install chromium webkit` in `desktop/`. A download to J: | 0.1 h direct (measured), about 0.3 h with the workarounds (estimate) | low | high |
| 5 | `tsconfig.json`: `"assumeChangesOnlyAffectDirectDependencies": true` | 0.2 to 0.5 h (316 commands typecheck, 3.6 s each, some beside other work) | medium: an error two imports away can be missed until a run with no cache. CI has none, so it still checks everything, but after the push | high for the speed |
| 6 | `tests/csp.test.js:383`: skip when the staged file is older than `web/_headers`, unless `MBRD_STAGED` is set | 0.1 h (measured: 3.1 min of chasing in 4 days) | low: the release job sets `MBRD_STAGED` | high |
| 7 | `tests/mesh-limits.test.js:45`: measure processor time (`process.cpuUsage()`), not clock time | under 0.1 h | low | medium |
| 8 | `CLAUDE.md`: after an edit to `index.html`, run `node tools/gen-shell.mjs` before the tests | under 0.1 h | low | high |

Not worth doing: a faster suite (14 s now), save.bat, CI, and another line about running the suite less often. That
rule is there and the count did not move; all 103 quick repeats cost about 48 minutes a week.

#### Not measured

- How much of the waiting could have been used for other work. 147 of the 260 long calls were in helper agents.
- Whether fix 3 works with `exclude_commands` alone. The settings were not touched.
- Processor and memory use: the logs hold times only.
- The full suite, the phone and the browser scripts were not run, so their causes come from the scripts and the logs.
- "Before" adds up to 39.8 h here and 21.2 h in the 25 December audit. That one says it used only days with true start
  times; why the gap is this large was not traced. Compare before and after inside this file only.

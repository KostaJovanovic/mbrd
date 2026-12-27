# Transfer all to app: plan (2026-12-26)

Status: built the same day. Checked in Edge, Firefox and the desktop app. Not yet
checked on a phone.

A row in the website's Export fold makes one file. Opened in the Windows, Mac,
Linux or Android app, it puts every board, cut-out and setting there.

## What the user sees

**On the website.** Board tab, Export, last row: "Transfer all to app". Website
only. A press files the board on screen, shows progress, and downloads
`mbrd transfer 2026-12-26.mbrd_trnsfr`. Nothing in the browser is changed or removed.

**In the app.** The file opens like any board: double-click, "Open with", Open,
or dropped on the window. A box asks "Bring everything into mbrd?" and names what
is inside ("12 boards, 40 cut-outs and your settings"). Answers: *Bring
everything*, *Keep my settings* (boards and cut-outs only), *Cancel*. Each board
becomes a file in the boards folder. Then the board that was open on the website
opens.

## What goes in

| In | Out, and why |
| --- | --- |
| Every board on the shelf, with its pictures, inner boards and undo history | Google sign-in: a file anyone can open must not hold it |
| Name, date and picture of each board | Drive sync links: sync is turned on again in the app |
| Your cut-outs and their groups | Things that belong to one device: quality, volume, open panels, app icon |
| Settings: look and dark mode, mouse wheel, pen, colour vision, favourite stickers, collage, playlist shuffle and repeat, board list | The five earlier versions of each board: they can make the file six times bigger |

## The file

- **It ends in `.mbrd_trnsfr`** (changed on 27 December from `.mbrd`), so it is
  not taken for a board. Files made before the change still open. v0.799.0 does
  not know the ending: it offers no double-click for it, and a dropped one
  becomes a file card.
- A ZIP: `mimetype`, `manifest.json` with `requires: ["transfer"]`,
  `transfer.json` (the list of boards, the cut-out box, the settings), then
  `packed/<n>.mbrd` and `cutouts/<id>`, all stored and not squeezed again.
- **A small `board.json` stub goes in too.** `unpackBoard()` looks for it before
  it reads `requires`, so without it an older app says "not an mbrd board"
  instead of "update mbrd".
- **Released apps refuse it safely** if one is renamed to `.mbrd`. Tried with
  v0.799.0's own reader: "This board
  needs a feature this version of mbrd does not have (transfer). Nothing was opened -
  update mbrd and try again." It does not offer the update itself, because that
  build cannot read a version number of three parts. Builds since 1.0 do, and open
  the file again after the update.
- **700 MB a file.** Under the 768 MB an archive is opened at without a question
  (`LIMITS`, `storage/zip.ts`). Past it there is "1 of 2" and "2 of 2". Each opens
  on its own, in any order. Cut-outs and settings are in the first.

## Rules for bringing it in

1. **Nothing in the app is overwritten.** A name that is taken becomes "Name (2)".
2. **Opening the same file twice adds nothing.** The app remembers each board's id
   and date. A board changed on the website since then comes in as a second copy.
3. **One bad board does not stop the rest.** It is named at the end.
4. **The transfer file never becomes the open board**, or the autosave would write
   over it.
5. **Android copies what it opens first** (`MbrdFiles.adopt`): a `.mbrd_trnsfr`
   into the app's cache, where it is deleted after a day. An older `.mbrd` one goes
   into the boards folder, and to the bin afterwards, or it would sit in the list
   as a board.
6. Settings are taken from a fixed list of names, never whatever the file says.
   Cut-outs go through `readBox()` and each picture is checked against its id.
7. The not-found and benchmark boards are refused at both ends
   (`notUsersBoard()`).
8. Opened on the website, it says to open it in the app. The website keeps 24
   boards, so bringing more in could push out ones already there.

## Where the code goes

- New `storage/transfer.ts`: make the file, read it, bring it in. Boards are read
  as slices of the file, one at a time, so memory stays small.
- `storage/storage.ts`: the check sits in front of every way in: `openFile()`,
  Open, and a drop (`openOrMergeFile()`, `mergeBoardFile()`). Boards are filed
  through `fileNewBoard()`, which gains a date.
- `storage/cutouts.ts`: add a whole box to the one that is there.
- `commands/file.ts`, `ui/settings-schema.ts`: the command and its row.
- The ending, in every app's way in: `desktop/argv.mts`, `files.ts`,
  `installer.nsh`, `electron-builder.yml`, `MbrdNames.java`, `MbrdFiles.java` and
  the Android manifest. No change to the service worker's rules.
- **`.mbrd` schema change:** a new `requires` name, written into
  `research/docs/mbrd-format.md`.

## Checks

- Tests: there and back with several boards, cut-outs and settings; the same file
  twice; a changed board; a damaged board among good ones; a cut-off file; a
  settings name not on the list; the current released reader refusing it; the
  split at the size limit.
- By eye: made in Firefox and Edge, opened in the desktop app off screen, and in
  "mbrd TEST" on the phone.

## Order of release

The website goes live at a push and the apps only at `save.bat release`. Use
`save.bat release` for this one, so an app that can read the file exists minutes
after the website can make it.

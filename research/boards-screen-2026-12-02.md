# The board list ("Your boards"): audit and plan, 2026-12-02

The screen `cmds.library` opens: `ui/library.ts` and `css/library.css`, over
`listBoards()` / `deleteLibraryBoard()` and the rest in `storage/storage.ts`.
The maintainer's complaint: it looks bad on PC, phone and the apps, it feels
bad to use, and boards cannot be deleted.

## How it was checked

- Read `ui/library.ts`, `library.css`, the storage functions it calls, the
  desktop `boards.trash` (`desktop/boards.ts`) and Android's
  `MbrdBoards.trash`.
- Drove the built bundle with Playwright, in Edge and Firefox at 1280×800
  and in Edge as a 390×844 touch phone, with three boards on the list. The
  page was served from `web/` through `route()`, since the dev server was down.
  Screenshots and measurements are below.
- **Not checked:** a real phone, the Android APK and the Electron window. The
  apps run the same `web/` code, so everything below applies to them, but
  long-press behaviour in the WebView was not tried on hardware.

## Findings

### A. Broken: why "can't even delete boards"

The storage half works. `deleteLibraryBoard()`, desktop `shell.trashItem` and
Android's move into `.trash/` all do what they say. The screen loses the
gesture before it gets there:

| # | What | Evidence |
|---|---|---|
| A1 | **The delete cross is invisible until hovered** (`.library-del { opacity: 0 }`, shown only on `.library-card:hover`). A touch screen never hovers, so on a phone and in the Android app there is no visible way to delete. On PC it shows only while the pointer is over that exact card. | Measured opacity `0` at rest in all three runs. |
| A2 | **The board on screen has no cross at all**, and its only delete ("Delete and open another") is in the right-click menu. | `card()`: `if (!b.current)` around the cross. |
| A3 | **In Firefox the board on screen has no right-click menu either.** Its Open button is `disabled`, and Firefox does not dispatch events from a disabled button, so the card's `contextmenu` listener never runs. On Firefox, the browser the maintainer tests in, the board you are on cannot be deleted, duplicated, or have its earlier versions opened from this screen. | `menuOnCurrent: 0` in Firefox, `1` in Edge. |
| A4 | **The right-click menu is the only home of Duplicate, Earlier versions and delete-current**, and nothing on the card says it exists. On iOS a long press sends no `contextmenu`; on Android it does, but the card has no `user-select: none`, so a long press can start selecting the title text instead. | `library.css` has neither `user-select` nor `-webkit-touch-callout`. |
| A5 | **Tab does nothing inside the delete confirmation.** The list's own tab trap (`onKey`, capture phase, on `window`) sees focus outside `#library`, cancels the Tab and focuses a button behind the modal `<dialog>`, which is inert. Focus stays on Cancel. | `tab: ["Cancel","Cancel"]` in Edge and Firefox. |
| A6 | **Escape closes two layers at once.** Escape in the delete confirmation closes it *and* the whole list; Escape on a card's menu closes the menu *and* the list. Same cause: the list's capture listener runs first and does not know anything is open above it. | `escape: {ask:false, library:false}`; list gone after Escape on its menu, all three runs. |

### B. Looks bad

| # | What | Evidence |
|---|---|---|
| B1 | **Phone: the close button is pushed off the panel.** The head is one non-wrapping row of a title and four buttons; at 390px it overflows by 13px, the cross is clipped, and "Example board" and "New board" wrap onto two lines at 52px tall. | `headOverflow: 13`, screenshot. |
| B2 | **Phone: one board per screenful.** `minmax(180px, 1fr)` gives one 342px column, so each card is ~560px tall and the second board is cut off at the fold. A phone app shows two columns of smaller cards. | Screenshot. |
| B3 | **Phone: a floating card instead of a screen.** 24px of backdrop on every side, the app's own toolbar showing above and below, `max-height: 86vh` (the `vh` bug on mobile browsers). It reads as a desktop modal shrunk down, not a screen of the app. | Screenshot. |
| B4 | **Focus lands on "Example board" on open**, the first button, so the least important action wears the heavy focus ring as if it were the default. | Screenshot, both sizes. |
| B5 | **Four peer buttons in the head** (Example board, Starter…, New board, close) at the same weight. New board, the one that matters, is neither first nor primary. | Screenshot. |
| B6 | **Boards cannot be told apart.** Every new board is "New board Dec 2", every age is "just now", and the thumbnail is the board's own title card in a grey frame. Three cards in the test were identical. | Screenshot. |
| B7 | A card with no picture (a folder file never opened, a Drive-only board) is a blank grey box. The Drive card is titled "In Drive only". | `cloudCard()`, `.library-thumb` background. |
| B8 | No motion anywhere: the panel pops in, a deleted card makes the whole grid jump (a full `render()` rebuilds every card), and a switch gives no sign on the card that was pressed while a large board unpacks. | `render()` after every delete. |

### C. Feels bad / missing what a real app has

| # | What |
|---|---|
| C1 | **Hard to reach.** On the web it is the third button in the sidebar's File section; there is no keyboard shortcut. Only the desktop menu has `Ctrl+B`, and the Android app has no menu bar. |
| C2 | **No undo.** Delete is a confirmation dialog every time, including in the apps, where the board goes to a bin and could simply come back. Real apps delete at once and offer Undo. |
| C3 | No keyboard use of the grid: no arrow keys between cards, no `Delete`, no `F2`, no Enter-to-open on the current card (it is disabled). |
| C4 | No search or sort. Fine at five boards, a scroll hunt at forty. |
| C5 | No rename from the list. A board is renamed only by opening it and editing its title. |
| C6 | Tapping the board on screen does nothing (disabled). In every app switcher that means "take me back to it". |
| C7 | No multi-select, so clearing out ten test boards is ten menus and ten dialogs. |

## Plan

Smallest complete change first. Everything reuses what exists: `openAnchored()` /
`menuButton()` / `isMenuOpen()` (`ui/menu.ts`), `toast(msg, kind, {label, run})`
with its held Undo line (`ui/overlays.ts`), `ask()`, `icons.svg` (`i-more`,
`i-delete`, `i-rename` exist). No new menu, no new dialog, no new storage
format. **No `.mbrd` schema, generated-catalogue or service-worker change in any
phase.**

### Phase 1: make delete work everywhere (fixes A1–A6, C6). About 60 lines.

1. **A visible `⋯` button on every card, the current one included**, top right
   where the invisible cross was, always shown (not hover-gated), 32px touch
   target. It opens the card's existing menu at the button (`menuButton()`,
   which already does the `justDismissed()` dance). Delete the `.library-del`
   cross and its CSS. The menu becomes the one place for Open, Duplicate,
   Earlier versions, Delete, on every input method.
2. **The current card stops being `disabled`.** Mark it `aria-current="true"`.
   Pressing it closes the list (back to the board). Fixes Firefox's dead menu
   (A3) and C6.
3. **`onKey` stands down when something is above the list**:
   `if (isMenuOpen() || document.querySelector('dialog[open]')) return;` at its
   top. Fixes A5 and A6. Turning `#library` into a modal `<dialog>` would also
   fix both, but it would put the list in the top layer above `#toast`, and
   Phase 2's Undo has to show over it, so not that.
4. `.library-grid { user-select: none; -webkit-touch-callout: none; }` so a
   long press on Android opens the menu and selects no text (A4).
5. Focus on open goes to the first card, not the first head button (B4).

Check: the browser suite has nothing for the list; add one test to
`tests-browser/` that opens it, opens a card's `⋯`, deletes, and asserts the
card is gone and Tab moves inside the confirmation. Firefox and Edge.

### Phase 2: a screen on a phone, a sheet on PC (fixes B1–B5, B8, C2). About 120 lines, mostly CSS.

1. **Head:** title, then one primary **New board** button with a `▾` beside it
   for Starter and Example (one `openAnchored()` menu, entries already exist),
   then the close. Two buttons instead of four, so it fits at 320px.
2. **Phone (`max-width: 600px`, in `library.css`, not `mobile.css`, so the
   module keeps its own rules):** the panel fills the screen (`inset: 0`,
   no radius, `100dvh`, safe-area padding on all four sides), the head sticks,
   and the grid is `repeat(2, 1fr)` with a 3:4 thumbnail. The close becomes a
   back arrow on the left, as an app screen has it.
3. **PC:** keep the centred sheet; `minmax(200px, 1fr)` and `max-height:
   min(86dvh, 760px)`.
4. **Delete without the dialog, with Undo**, in the apps and the web alike:
   the card leaves the grid at once (a 150ms fade and collapse, no re-render),
   a toast says "Moved *Trip* to the bin" or "Deleted *Trip*" with **Undo**,
   and the real `deleteLibraryBoard()` runs when the toast retires or the list
   closes. Undo puts the card back. The delete deferred rather than reversed
   means no new IPC and no restore path on any platform; if the app is killed
   within those six seconds the board is simply still there, which is the safe
   way to fail. The web's "Save a copy first" moves into the card menu as
   **Download** (`saveLibraryCopy()`), always available rather than only at the
   moment of deletion. See decision D1.
5. Open: a 160ms fade and rise on the panel (`prefers-reduced-motion`
   respected). Switch: the pressed card shows a spinner over its thumbnail
   until `switchBoard()` resolves.

### Phase 3: what makes it feel like an app (C1, C3–C5, C7, B6, B7). Each item stands alone.

1. **Shortcut on the web too:** `Ctrl+B` as a command key, matching the
   desktop menu. And a Boards entry in the phone's own chrome, not only in the
   sidebar (decision D3).
2. **Keyboard grid:** arrows move between cards (roving `tabindex`), Enter
   opens, `Delete` deletes (with Undo), `F2` renames.
3. **Search field** in the head once there are more than eight boards;
   filters on title and file name. A sort (Recent / Name) in the same
   `▾` menu.
4. **Rename from the menu.** Not a one-liner: a non-current board's title
   lives inside its packed file, and changing only the row is undone the next
   time the board is opened. The honest version is: desktop and Android rename
   the file (`boards.rename` exists), and the row, and the title is rewritten
   inside the board on its next open; the web rewrites the row and the title
   on next open. Needs its own small design; listed so it is not forgotten.
5. **Select mode** (long press on phone, `Ctrl`/`Shift`+click on PC): a bar
   with "Delete *n*" and one Undo for all of them.
6. **Told apart:** under the title, the date and time it was last changed
   ("Today 14:05", "2 Dec") instead of only "just now"; a placeholder glyph
   for a card with no picture; the Drive-only card says "From Google Drive"
   and its date.

## Built, 2026-12-02

All three phases, with the recommended answer to each decision below: Undo
and no confirmation everywhere (D1 a) and full screen on a phone (D2). D3 was
built as a **Boards** button in the sidebar's head and then taken out at the
maintainer's word: the list stays in the File section, with `Ctrl+B` on the web
too. Where the build differs from the plan:

- **No `▾` beside New board.** It was built with the starters and the example
  board behind it and taken out the same day: the head offers only New board.
  Both remain in the command palette and the desktop menu.

- **Found while building:** with the list open, Delete on a focused card also
  deleted the cards selected on the board behind it. `overlayOwnsKeyboard()`
  in `canvas/input.ts` now counts `#library`.
- Undo needs to know when its toast has gone, so `ToastAction` grew an
  optional `gone()` (`notify.ts`, `ui/overlays.ts`), called once when the line
  retires unpressed, and at once where no toast can be shown.
- Long press on a touch screen **picks** the card (select mode), as a phone's
  file lists do; the menu is the ⋯. Ctrl/Shift+click picks with a mouse.
- Rename: `renameLibraryBoard()` (`storage.ts`) renames the row, and the file
  where it is in the boards folder; a folder file with no row gets one.
  `switchBoard()` now gives the opened board its row's name, which also
  makes a duplicate's "copy" and an earlier version's date stick, where
  before they were lost on opening.
- Search shows from nine boards. Sort (Recent / A–Z) is a pref,
  `mbrd.boardsSort`. The board on screen is always first.
- `whenLabel()` (`util.ts`) replaces `ago()`: "Today 14:05", "Yesterday",
  "2 Dec", tested in `tests/library.test.js` with `setLibraryTitle()`.
- **Reworked the same day at the maintainer's word.** The panel is fixed: the
  sidebar's `--panel-inset` from every edge, so it never changes size while it
  is up, and full screen on a phone. No motion at all: no rise on open, no
  fade or slide when a board goes, no pulse while one opens. Tiles or a list
  (pref `mbrd.boardsView`): the list is one row per board with a small picture,
  the name (and file), Modified and the ⋯, under column heads that sort.
- No `.mbrd` schema, generated catalogue or service-worker change, and no
  change to `index.html`. Two icons added to `icons.svg`, `i-view-tiles` and
  `i-view-rows`.

## Decisions for the maintainer

- **D1. No confirmation for web boards?** In the apps a deleted board goes to
  a bin, so Undo plus the bin is enough. On the web a deleted shelf board is
  gone for good once the toast expires. Options: (a) Undo only, the same as the
  apps (recommended: six seconds plus a held toast is what Gmail and Docs do);
  (b) keep the dialog on the web only; (c) a "Recently deleted" section that
  keeps web boards 30 days (real storage cost, more code).
- **D2. Phone: full screen**, as above, or a bottom sheet that leaves the
  board visible behind? Full screen recommended: the list is a place, not a
  question.
- **D3. Where Boards lives on the phone.** Today: sidebar → File → Boards.
  An app would put it one tap from the board (the header's title, or the
  hamburger's first row).

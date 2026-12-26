# The rest of the interface, in the sidebar's language

**Status: done, 2026-12-23**, one commit per step of section 7. Some numbers moved
in the redesign of 2026-12-25 (rows are 30px, what is on is black in Neutral):
[`docs/look.md`](../docs/look.md) is what holds now. The look was approved by the maintainer on 2026-12-23, with the album
art kept in the playlists. Tried first as injected CSS on the running app (v0.844)
at Middle, Softish, Harsh and dark; section 6 says what that showed.

Built differently from what is written below:

- **No `parts.css`.** The shared parts sit in `sidebar.css`, beside the row, the
  tick and the slider they go with, so there is no new link and the service
  worker's list does not change.
- **The shared close is a plain button** (`.sheet-btn.sheet-close`): an even 16px
  glyph in 28px centres on a background. The sidebar's two keep their one-svg
  plate, which `tests/close-plate.test.js` holds.
- **A small question has no close**, since Cancel is the same press: `#ask`, the
  colour picker, Link properties, the note composer.
- **Restore all and Empty stay put** under the drawer's shelves, outside what
  scrolls, so a full drawer still has both in reach.
- **The wallpaper chooser's Done is its close.** Done is left only in the
  wallpaper editor, where it goes back to the small pictures.

The sidebar was redrawn on 2026-12-23 (c0f7a5ee to ca0e9c4d). Two versions were
turned down on the way ("even more sloppy", "spliced together hastily", "too all
over the place"). The one that stayed took a part the app already had, the
right-click menu's row, and used it for everything. The rest of the app is still
in the state that was turned down: each panel was dressed on its own.

## 1. What the sidebar decided

1. **One row.** A grey 16px icon, a name, and at the far end the value,
   shortcut, tick or ›. 32px high, no box. Everything is this row.
2. **Shape by fill, not by outline.** Hover is `--paper-2`, pressed or chosen is
   `--paper-3`. An outline is left only where there is nothing to fill: an empty
   tick box, a colour swatch.
3. **Groups are split by a thin line**, not named by a heading.
4. **One headline**, upright, in the display face at its own weight, 25px.
5. **Accent means "on" or "do it"**: a tick, a slider's thumb, the text of what
   is live. It is never decoration, so icons at rest are grey.
6. **One of several is a switch**: words side by side, the chosen one filled.
7. **Sliders take the full width**, their value at the right of the name.

## 2. Where the rest departs, measured

| part | today | the sidebar's |
| --- | --- | --- |
| titles | five dressings: 21px italic (seven dialogs), 21px upright 400 (Drawer, Stickers, Playlist), 21px upright 300 (Edit picture), 15px bold serif (viewer), 15px bold sans (Your boards, set apart from every other) | 25px upright |
| close | nine separate rule blocks, two corner shapes, two greys; Credits, Shortcuts and Board contents have none, only a Close button at the foot | one, top right |
| tick boxes | the browser's own in Save image | drawn, 18px |
| small labels | letter-spaced capitals in Stickers, Find and the viewer; grey italic serif over every field in Save image and Link properties | none, or plain small grey |
| buttons | outlined boxes, pills (Edit picture), 11px words (Drawer), accent words (wallpaper), a filled one (New board) | the row, or the foot pair in section 3 |
| icons at rest | accent in the toolbar, pen bar, document editor and connection chip; grey elsewhere | grey |
| switch | a sunken track with a raised, shadowed chip (Your boards) | filled word |
| keys | boxed keycaps, before their meaning (Shortcuts) | plain, at the end of the row |
| panel corner | 13px on dialogs, Drawer and viewer; 10px on the sidebar, Stickers and Your boards | 10px (`--leaf`) |

Faults found on the way, worth fixing whatever happens to the rest:

- Edit picture opens with the browser's black focus ring on its close, and Save
  image on a phone with one round the whole box.
- A sound opened in the viewer shows the browser's own player
  (`ui/viewer.ts`, `el.controls`).
- A dialog's focused button wears a ring with a gap outside its outline, so it
  reads as two rings.
- Find calls a note "(unnamed)" when its first line is right there.
- "Restore all" and "Empty" show over an empty drawer.

## 3. The parts

The sidebar's row, tick, switch, slider, title and close as classes any panel can
wear, and each panel's own copy deleted. The work is mostly deletion.

- **Sheet.** `--paper-card`, one hairline, `--leaf`, `--shadow-2`. 18px in from
  the sides. No line under the head: a line shows only while content is scrolled
  past it, as in the sidebar.
- **Title.** `--side-title`, `--display-weight`, upright. Only for the *app's*
  names (Stickers, Save image). When the title is the user's own file, it is a
  row: name at body size, details in grey after it. A big title over a document
  that opens with its own heading made two headings.
- **Close.** The sidebar's, svg and all (it draws its plate and cross in one
  picture so they cannot come apart). Every sheet has it at the top right.
- **Row, tick, switch, slider, value ›.** As they are.
- **Number and text fields.** A `--paper-2` fill with no outline; focus adds the
  accent line. A number sits at the end of its row with its unit in grey.
- **Foot.** Only where there is something to decide. Two halves of the column,
  34px: Cancel in `--paper-2`, the action in accent. A destructive action is in
  `--danger`. Sheets that only show something have no foot.
- **Small label.** Plain, small, grey. Only where the group's name tells you
  something the contents do not, which today is Shortcuts alone.
- **Backdrop.** Dimmer, no blur. It is one more thing the sidebar does not do.

## 4. Surface by surface

**Bars on the board** (toolbar, zoom, undo, timeline ends, pen bar, connection
chip). The row, lying down: a 4px inset, no seams between buttons, grey icons, a
filled shape on hover. A thin line only between groups: Files to Stickers, then
Join and Arrange, then Find; zoom, then fit and home, then the lock. An armed
tool is `--paper-3`. The timeline's play and gear lose their boxes.

**Find** becomes the same list as the S menu: type icon, name, type in grey at
the end. A note with no name is called by its first line, and the matching words
stay as a grey second line when the match is not in the name.

**Save image, Edit picture, Link properties, Add a colour.** One layout for
anything with settings: *the sidebar's column on the left, the thing it changes
on the right.*

- Save image: Detail, Margin, Quality, a line, the ticks, the foot.
- Edit picture: turn, flip, flop and Remove background as rows, a line, the crop
  shapes as a switch, a line, three sliders, a line, Reset, the foot. The
  picture gets the rest of the width. Under 900px it goes back on top.

**Shortcuts, Credits, Board contents.** Title and close, no foot. Shortcuts:
meaning first, keys plain at the end, a comma between alternatives. Credits was
redrawn on the same day and changes only its title and close.

**Your boards.** Title, sidebar switch for tiles and list, New board kept in
accent as the one action. A tile is a picture with its name under it, no card
round the two; the picture keeps a hairline, without which a new board
disappears at Softish. List rows lose the lines between them. Connect Google
Drive is a row.

**Drawer, Stickers, Playlist.** The same head. Drawer: Restore all and Empty are
rows under the cards, there only when it holds something. Stickers: lines in
place of the four headings. Playlist: a track is a row with its length at the
end. **The album art stays, at the size it is now** (the maintainer, 2026-12-23:
the trial had shrunk it away), in the window, the Playlist board and the player
alike, with the playing track's bars over it; a track with no art keeps its
numbered tile, so the names line up. The row is as tall as the art needs. The
one playing is accent text with no tint; picked tracks are filled, not ringed. The play
button is a filled disc in both players.

**Viewer.** The head is a row (section 3). Pictures keep the dark stage. Sound
gets the app's own transport.

**Document editor and note bar.** Lightest touch: grey icons, pressed is
`--paper-3`, no captions under the groups, no outlines round the styles.

**Tour bar, tour editor, wallpaper chooser.** The same head, close, rows and
foot. No change of layout.

**Phone.** The same parts at the touch size. Nothing moves.

## 5. Not touched

The board and everything on it, the wallpaper, the toasts, the splash, every
word, every sound and motion, the palettes and the three Whimsy levels. Each
level keeps its own corners, faces and weights, because the parts read the same
tokens the sidebar does. "Turn left" and "Turn right" for Left and Right in Edit
picture is the one wording this asks for, since a row reads alone.

## 6. What the trial showed

- The parts hold at all three levels and in the dark, with no level needing a
  rule of its own except Softish's round bars, whose inner shapes need the
  larger corner.
- Shortcuts fits whole in a 1280 by 800 window. Today it scrolls there.
- Edit picture's picture is smaller in a small window, since the column takes
  width where the old controls took height. That is the one real cost.
- Not tried: a phone, Firefox, the tour, the wallpaper chooser, hover and focus
  states.

## 7. Order

Each step is one commit, and the app is whole after each.

0. **Settle the branches.** `s10` carries a 609-line `landscape.css` written for
   the old look and waiting for this. A trial merge of `s10` conflicts only in
   the built bundle and one browser test, so it goes in first. `performance`
   conflicts in eight files. The Collage letters box is being built in
   `dialog.css` at the time of writing; it should land first too.
1. **The shared parts** (built): titles, closes, corners, ticks, backdrop and focus rings everywhere. Biggest gain for
   the least risk, and it fixes the ring faults above.
2. **Bars on the board** (built).
3. **Dialogs** (built): Save image, Edit picture, Link properties, colour,
   questions, Shortcuts, Board contents. The column is `.rows` in a
   `.sheet-split`; `.rows` is what the sidebar's row rules hang off now.
4. **Panels** (built): Find, Your boards, Drawer, Stickers, Playlist.
5. **Viewer, editor, note bar, tour, wallpaper chooser** (built).

## 8. What breaks silently

- A new sheet needs its `<link>`, and document order is the cascade.
  `tests/css-order.test.js` and `tools/gen-shell.mjs` follow from it. This
  changes the service worker's list, so say so in the commit.
- `tests/close-plate.test.js` reads the close's numbers out of `sidebar.css` and
  names two ids. It moves with the part and should then cover every close.
- `ui/toolbar.ts` measures the bar to decide when to drop words
  (`scrollWidth`), so new insets move the widths at which it does. Check every
  step of it, with the sidebar open and shut.
- The segments are `content-box` and two short so that a 16px icon lands on a
  whole pixel. Without seams each can be a plain 34px square, which also does.
- `--panel-inset`, `--foot-left` and `--foot-right` (`chrome.css`) assume the
  bars' present widths.
- The slider's look is one `:is()` list in `sidebar.css`. A host that leaves it
  prints the browser's track.
- Ids stay: `tests/element-ids.test.js`, and the scripts, find things by them.
- Check each step at 3x in Firefox and Edge, in every state, at all three
  levels, light and dark.

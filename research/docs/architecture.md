# How mbrd is put together

The one canonical description of the app's structure. `README.md` is for people
using a board; `CONTRIBUTING.md` is for working on the repository;
`research/docs/mbrd-format.md` and `research/docs/layout-settings.md` are specifications, and
`research/docs/look.md` is how the app looks and why. This is the map.

Read it before a first change, and read the header of any file you are about to
edit: module headers here carry the *why*, often at length, and are usually
more specific than anything below.

---

## The shape of the thing

There is no runtime dependency and no framework. There is a build step: the app
is TypeScript, and `index.html` loads `assets/app.js`, one bundle esbuild
writes from `main.ts`. `npm run dev` rebuilds it on save. The sources ship
beside it; no source map does.

`package.json` declares no runtime dependencies; its three devDependencies are
for the lint, the typecheck and the build. `npm test` needs none of them and no
install at all; Node strips types natively from 22.18. Nothing in `tests/` is
served.

```
web/                     the application, and the document root
  index.html             head, an empty tab strip, an empty panel body, dialogs
  sw.js                  the offline shell
  lab.html               a bench for the palette extractor, deliberately not cached
  assets/css/            fifteen subsystem files, in load order (= the cascade)
  assets/app.js          the built bundle - what the page actually loads
  assets/js/             the app in TypeScript, split by responsibility
tools/                   serve.py + qr.py (dev server and its terminal QR),
                         gen-formats.mjs, gen-stickers.mjs, preset-oklch.mjs
server.bat, save.bat     the Windows launcher, and the release stamper
desktop/                 the desktop shell, a second package (see below)
mobile/                  the Android shell, a third package (see below)
tests/                   node --test, no install
research/                the reasoning behind past decisions; research/docs/
                         is the specifications, this file among them
```

### Layering

```
util / geometry  ←  state  ←  { import, storage, canvas }  ←  ui
```

Two edges run sideways between peers, and only two. `canvas` reaches into
`import` for the generated format catalogue, and `storage` reaches into
`canvas/note-model.ts` for the note flavour of Markdown that `.mbrd` sidecars
are written in: pure string functions, and the alternative is the file format
carrying a second answer to what `# ` means. Both are named in
`tests/layers.test.js`, and every other module of the far side is closed:
`storage/x.ts → canvas/anything-else` fails, exactly as `canvas/x.ts →
import/anything-else` does. **A `ui/` module imported from `canvas/` is a
layering regression**. `tests/layers.test.js` enforces the graph, so it is a
test failure and not a style note.

Anything that builds an item's DOM belongs under `canvas/`. That is why
`renderers.ts`, `notes.ts`, `audio.ts` and `model.ts` live there rather than
under `import/` or `ui/`.

The bottom of the graph is wider than `util`/`geometry`, and `util` itself is
narrower than it was. It had grown to 646 lines and seven unrelated concerns
while forty-four modules imported it, which made it the widest coupling in the
codebase and the least deliberate: a module that wanted `clamp` was taking a
hand-written SHA-256 and two DOM overlays with it. It is 218 lines now.
`crypto.ts` holds the digest (two callers, both in `storage/`), `prefs.ts` the
localStorage layer, `media/transport.ts` the waveform builders, and the toast
and the waiting strip split in two; see `notify.ts` below, which is the
interesting half.

`measure.ts`,
`mesh.ts` (and `mesh/`), `arrange/arrangements.ts`, `import/budget.ts` and
`canvas/spatial.ts`
are pure (no DOM, no `state` import) and are meant to stay that way.
`mesh.ts` sits at the top level rather than under `canvas/` for exactly that
reason: it is struct reading, and only `canvas/model.ts` turns its output into
pixels. It is now a door in front of eleven readers rather than one file holding
three: `mesh.ts` keeps `meshKind()`, `parseMesh()`, the up-axis question and the
original STL / OBJ / glTF readers, and `mesh/` holds the rest one format to a
module over a shared floor (`mesh/shared.ts`), a synchronous DEFLATE and ZIP
reader (`mesh/zip.ts`), a DOM-free XML scanner (`mesh/xml.ts`) and a CAD
tessellator (`mesh/brep.ts`). The graph is one way and shallow (`mesh.ts`
imports `mesh/*`, and `mesh/*` imports `mesh/shared.ts` and `consent.ts` and
nothing else), and **every reader under it is synchronous end to end**, which is
what the per-parse ceilings and the `lift` retry contract both rest on. `web-graph.ts` and `web-route.ts` are there for the same reason: the
spanning tree and the orthogonal router are arithmetic over points and boxes,
and only `canvas/web.ts` draws what they decide. The router's
obstacles are handed in, which is what keeps it down here rather than reaching
up into `canvas/spatial.ts` for them.

Eleven more sit down there for a different reason: they are what `state.ts` was
split onto, and across two rounds of it they have taken two thirds of the file:
3,202 lines to 1,806, then a regrowth to 2,607, then 2,607 to 1,260.

| module | holds |
| --- | --- |
| `board-store.ts` | the `bus`, the `selection`, the dirty flag |
| `board-model.ts` | the board's shape, its defaults, the `byId` index |
| `history.ts` | the undo/redo engine |
| `sticky.ts` | which note or sticker is stuck to what, and which of them are pinned |
| `fences.ts` | which card is inside which region |
| `layout.ts` | the Mobile pack, both geometry profiles, the undoable geometry writes, and the board-wide snap sweep |
| `stacking.ts` | z-order |
| `board-schema.ts` | the `.mbrd` in both directions: every `normalize*` and `serialize*`, and `loadBoard` |
| `onboarding.ts` | the ghost, hint and 404 cards: their ids, their geometry, and the two session latches |
| `tv.ts` | the TV: its channels, the clock that says when it comes on, and its card, put on a board with no commit |
| `clipboard.ts` | the internal clipboard |
| `connections.ts` | every write to `board.connections` |
| `trash.ts` | the drawer's contents: delete and restore, which are two directions of one door |

And four more from the `util.ts` split, down here for the older reason: they
are what everything else stands on:

| module | holds |
| --- | --- |
| `crypto.ts` | the hand-written SHA-256, and its two callers are both in `storage/` |
| `prefs.ts` | the `localStorage` preference layer |
| `media/transport.ts` | the waveform path builders, shared by four players |
| `notify.ts` | `toast()` and `busy()`: the *channel*, with no DOM in it |

`notify.ts` is the one worth stopping on, because it is a layering answer rather
than a filing one. Five modules that are forbidden from importing `ui/` still
have to tell somebody something: `state.ts`, `clipboard.ts`, `connections.ts`
and both modules in `storage/`. Moving the toast into `ui/` would have made all
five illegal; leaving it in `util.ts` was what put a DOM overlay underneath
forty-four importers in the first place. So the message and the drawing of it
are two modules. `notify.ts` sits at the bottom with no imports at all and
`ui/overlays.ts` supplies the implementation through `setOverlays()`, the same
injection shape as `setAssetNameLookup()` and `setPrompt()`, and `main.ts` wires
it as its first statement.

Unwired, `toast()` does nothing and `busy()` hands back a frozen job whose
methods are no-ops. That is not a defensive nicety: it is what keeps all five of
those modules importable in a test with no browser, which is the property
`tests/imports.test.js` exists to hold. `ui/overlays.ts` has exactly one
importer.

The second round is worth reading as a set of arguments rather than as five more
files, because each one answers *why is this allowed out of the mutation door*
differently. `board-schema.ts` is out because reading a file is a pure
`raw → clean` transformation and only the assignment that swaps the result in is
a mutation. The reader has to be reachable without the door, or every change to
the format is a change to the door. `onboarding.ts` is out because it is content
and policy: every function in it is hydration, no commit and no history, which is
what made it the wrong tenant. `clipboard.ts` is out because nothing in it
touches the board at all (the clipboard is not board state, is never saved and
has nothing about it to undo), so cut and paste stayed up in `state.ts` and call
down into it. `connections.ts` and `trash.ts` are the two that are simply
mutations of one concern that had been filed by accident: `board-model.ts`
already owned the *shape* of a connection, and delete and restore had been
sitting four hundred lines apart. `TRASH_LIMIT` went to `board-model.ts` rather
than to `trash.ts`, because the file reader holds an arriving bin to it too and a
base module cannot reach up. There is a `trash.ts` at the base and a
`ui/drawer.ts` at the top: the board's word for the store is `trash` and travels
inside every `.mbrd`, and the interface's word for it is the Drawer. The two are
deliberately not renamed into each other, because renaming the base one would be
a schema change for the sake of a label.

All of them are re-exported by `state.ts` under their old names, so nothing
imports them directly and no caller knows they exist, and **none may ever import
`state.ts` back**, since a concern lifted out of that file can only stay out if
what it stands on is lower than what it left. `tests/layers.test.js` lists them
as BASE, which is what enforces it; that list *is* the split, not a note about
it.

`fences.ts` is the one that was never in `state.ts`; it was written down here
because it belongs to the same floor and answers the same kind of question. It
reads `board.layouts` directly rather than through `layout.ts`'s helper for it,
and that is deliberate: `layout.ts` calls `refence()`, so reaching back the other
way would put the two on a cycle.

Two things about that shape are worth knowing before adding to it. The Mobile
pack and the layout profiles are **one** module however they read as two:
`placeMobileItems()` and `completeLayout()` call each other, so splitting them
would be two modules importing each other. And the façade is written out
explicitly rather than as a star re-export, which is deliberate: the one thing
that broke during the split was four names that `state.ts` re-exports but never
uses itself, and being explicit is what made that break loudly in five test
files instead of quietly at runtime.

### Nothing is a dependency

`storage/zip.ts` inflates its own entries, `mesh.ts` and `mesh/` read eleven 3D
formats by hand (including a DEFLATE decoder of their own, because a `.3mf` is a
ZIP and `parseMesh()` has to stay synchronous, and a boundary-representation
tessellator, because a `.step` contains surfaces rather than triangles and the
alternative was twelve megabytes of OpenCASCADE),
`import/artwork.ts` walks ID3v2 / MP4 atoms / FLAC blocks itself,
`optimize/opus.ts` wraps WebCodecs' bare Opus packets in an Ogg container it
writes by hand, `ui/markdown.ts` is its own CommonMark-and-GFM parser,
`import/document.ts` and `ui/documents.ts` read Office, OpenDocument, Krita,
Procreate, iWork and PSD out of their own containers, and `ui/pigments.ts` does
its own OKLCh. That is the repo's one real property: zero runtime dependencies.
A new format is a few hundred lines of header reading in the same style, not an
npm package.

The two document readers are the clearest illustration of what that buys and
what it costs. Between them they open eleven formats and neither imports
anything: every one of those formats is a ZIP with XML inside it, this repo
already owns a bounds-checking ZIP reader because a `.mbrd` *is* one, and the
browser owns an XML parser. What it costs is stated in `ui/documents.ts`'s own
header: it is layout and not typesetting, so a `.docx` reads as a flow of styled
runs rather than as the page Word would print.

They are three now, and the third is where the container walk went. A deck was
the one family the cheap answer did not reach: `docProps/thumbnail.jpeg` is
optional, current PowerPoint does not write it, and the exporters most `.pptx`
files actually arrive from (Google Slides, Keynote, LibreOffice, python-pptx)
never write one, so every deck was a grey card. `import/slide.ts` composites the
first slide instead, which is the only reader here that draws rather than reads:
the pictures at their real positions, the text at its real size, the background
behind both, and everything else (autoshape geometry, charts, tables, SmartArt,
theme inheritance) skipped rather than approximated. The line it must not cross
is in its header, and it is the same line `ui/documents.ts` draws: recognisable
at card size, not faithful at full size.

`import/ooxml.ts` is the seam that made that possible without a second copy of
the format. The relationship walk, the part lookup and the slide ordering were
inside `ui/documents.ts`, the importer may not reach into `ui/` and
`tests/layers.test.js` says so, and the choice was one module low enough for both
or two answers to "where does this picture live". That question having two
answers is the kind of disagreement that survives a year, which is the whole
argument for the file.

---

## state.ts is the only door

Every board mutation goes through `state.ts`, which emits on a shared `bus`:
`items`, `geom`, `item`, `selection`, `settings`, `layout`, `board`,
`board:load`, `trash`, `history`. Subsystems subscribe; **they never call each
other**.

Undo/redo is command-based (`commit(label, redo, undo)`), so a new mutating
operation must push its own inverse rather than relying on a diff. A command
that closes over a whole-board snapshot passes a fourth argument, `weight`: the
number of items it retains, so the history evicts on what it holds and not only
on how many entries it has.

Undo is not the only way back. `ui/drawer.ts` is the Drawer, and the two are
different models on purpose: undo is a stack, so it returns the *last* thing and
only if nothing has happened since; the drawer holds everything thrown away
(`TRASH_LIMIT`, 150) with no relation to what came after, taken back one at a
time. Restoring is a **drag** rather than a Restore button, because a deleted
item remembers where it was and that spot is usually why it was deleted: the
board has grown into the gap, so the drag is what says where it goes now. Title
and ghost cards are never filed there: the title card is a singleton that waits in
the drawer's Special tab, and a dismissed ghost does not come back
at all.

**A stuck thing travels with what it is stuck to, through both doors.** Deleting
a card takes every sticky on it (sticker *and* note, at any depth), and
restoring it brings them back on it, at the fraction of it each one held. The
relation is measured at the delete, where both are still on the board, and
carried across as `meta.stuckOf` on the drawer entry, because two entries in the
drawer have no geometry to measure against each other; it is dropped again the
moment they land. Stickers alone used to travel, on the argument that a note is
something somebody wrote, but nothing is lost either way, and what the old rule
produced was a note left hovering over the gap and re-measured onto whatever
happened to be underneath it.

The drawer is a panel of the board's **real cards**, each on a tile, three
across. It
stands at the bottom-left and flies in from that edge the way `#sidebar` does
(which is also what hides it) and, like the sticker pad and the player, it
cannot be moved or resized. There is no
second drawing of a card in the app: `buildItem()` from `canvas/item-dom.ts` is
what fills every slot, which is why a note in the drawer is its own words on its
own pad. Because a real card is a real decoder, a slot mounts its card when it
scrolls into the window and hands it back through `releaseCardContent()` (the
same door culling uses) when it scrolls out, with the quality dial setting how
many may be built per frame, how far ahead of the scroll, and whether a clip
mounts live or as the still it was already showing.

A tile holds a **pile**, not an entry: the host and everything stamped
`stuckOf` onto it, drawn where they sat on it. Three entries went into the drawer
and one card stands on the tile, which is what the restore does anyway. The
alternative was a note standing on its own beside the photograph it is stuck to,
where dragging either one back would bring both. Each card is given its real
world box relative to the pile's bounding box (`placeInPile`, the drawer's
`placeBox`) and the *pile* takes the scale, so a note stays the share of its
photograph it is on the board; fitting two cards into two boxes would not. A
rider whose host has been taken back out gets a slot of its own, which is the
honest picture.

### The entry point and the command surface

`main.ts` is the wiring point and nothing else: it builds the `Viewport`, calls
every `init*()`, and hands `cmds` to whoever needs it. It is deliberately small.
It is also the module esbuild is pointed at, so the import graph reachable from
it *is* the bundle.

`commands.ts` owns `cmds`, the single command surface that sidebar buttons
(`data-cmd="…"`), the keyboard and the context menu all drive. **A new
user-facing action is an entry in `cmds`, not a second event listener.**

Six modules were lifted out of `main.ts` when it grew past being readable
(1,962 lines, and the file every feature touched), and each is now the place its
subject lives:

| module | owns |
| --- | --- |
| `commands.ts` | `cmds`, the command surface |
| `perf/view-perf.ts` | the view-change performance governor and its arming |
| `ui/hud.ts` | the corner readouts: zoom, history, snap, count, save state |
| `ui/board-title.ts` | the board name and title card, on both layouts |
| `ui/board-actions.ts` | save-with-cooldown, reset, the three-press clear, rearrange, reload |
| `ui/board-view.ts` | the framing: opening view, geometry profile, Mobile bounds |
| `ui/viewer.ts` | one item, full size: the dialog and the table of views |

One of those seven is quietly still doing the job it was lifted out of.
**`ui/board-actions.ts` is a second wiring point**: it reaches into ten
different modules under `canvas/`, from a file that is otherwise a set of small
policies about single controls. That is the widest reach in `ui/` and it
is wider than `main.ts`'s, which is the tell: it was the half of `main.ts` that
kept the reaching rather than the half that kept the wiring. Nothing is wrong
with any one of those imports (a Rearrange has to repaint the grid, the grain,
the paper and the frame, and something has to know that), but it is worth
knowing before adding to it that the alternative shape is a `repaintBoard()` the
canvas owns, and that every import added here makes that shape more expensive to
reach. The module's own header says the same thing.

#### The viewer

`ui/viewer.ts` is one `<dialog>` and a dispatch table, and the table is the whole
of its design: `VIEWS` is keyed by item type the way `RENDERERS` in
`canvas/renderers.ts` is, so a new thing to show is one entry and neither the
module nor the markup changes.

It is asked *before* that table whether the file is a document, and by extension
rather than by type, because a document has no type of its own on this board. A
`.docx` that carried a baked thumbnail imported as an `image` (see
`import/document.ts`); one that did not imported as `generic`. Neither says
"document" and both must open as one.

Three readers stand behind it. `ui/markdown.ts` renders `.md`. `ui/documents.ts`
reads Word, OpenDocument, slides, sheets, CSV, SVG and comic archives out of
their containers. `import/pdf.ts` gained `openPdf()`, a paging entry point beside
the single-raster one import uses. Every one of them lands its text in the page
as a **text node**. Nothing in that chain touches `innerHTML` once, which is
what makes it safe to point at a file this app did not write, since there is then
no escaping to get right. SVG is the single exception, and it is parsed detached
and walked against an allow-list before anything of it reaches the page.

The Feed opens it on a tap and the canvas on a double-click; both also reach it
from the **Open** row that now leads the item menu.

A `.md`, `.txt` or `.fountain` opens to be read like any other document, and
the item menu's **Edit** row (and the viewer's own, while reading one) opens it
to be written in: asked with `edit`, the `text` view hands it to the **text
editor** under `ui/editor/`, in three layers. `model.ts`
is the document: blocks of runs, and every edit a pure `(doc, …) → doc`.
`markdown.ts` reads a file into it and writes it back, and **round trip is the
contract**: each block remembers the lines it was read from, a block no edit has
replaced is written back as exactly those lines, and whatever the editor does not
model (tables, HTML, footnotes, front matter, an image) is a raw block shown as
its source and never edited. So a file opened and closed untouched keeps its
bytes, and nothing is written unless the text changed. Inline Markdown is read by
`inlineTokens()` in `ui/markdown.ts`, the same tokenizer the card renders with,
so the two never read one file two ways. Those two layers are DOM-free and
`npm test` reaches them; `view.ts` is the contenteditable page, which does typing
on the model and patches the page, and reads back only what an IME or a phone
keyboard typed into it itself.

A save is an asset swap, not a new kind of anything: the text is hashed into the
store and `setItemText()` points the same item at it, so there is **no `.mbrd`
schema change** and the old bytes stay reachable through the timeline. Every save
in one opening of the editor folds into one undo step (`commitFolded()` in
`history.ts`). Past `EDIT_MAX` a file is a ceiling (`text-edit` in `consent.ts`),
and on a board open to others one past `DOC_ALONE` is written in by one person at
a time (`live/turns.ts`) and opens to read for the rest. A file that is not clean UTF-8 opens to read, since writing it back would
change bytes nobody touched. A sticky written past `NOTE_SHEET_MAX` becomes a
`.md` at the character that tips it over and opens here, growing out of the note;
see `NoteOverflow` in `canvas/notes.ts`. Written back down to fit before the
editor closes, it is a sticky again, open in the composer at the caret
(`unfileNote()`): the conversion and that opening's saves are taken back when
they are still the top of the undo stack, so the history reads as if the note
never left. A name cleared on the sheet leaves the document untitled: an empty
`name`, its kind still in `meta.ext`.

Two more modules sit beside those three. `vomit.ts` is Vomit Mode's lock as a
rule over the document rather than over keys: `keepsLocked(prev, next, lock)`
is asked of every edit the view makes and of whatever a keyboard typed into the
page itself, so a paste or a phone's autocorrection meets the same rule as a
key. `fountain.ts` reads and writes `.fountain` screenplays: each line one
block of kind `sp` holding its element, forcing marks written only where an
element would not be recognised without one, and the same round-trip contract
as Markdown. Both are DOM-free. The plan and what each phase changed from it is
`research/old/text-editor-2026-09-22.md`.

#### One menu, drawn in three places

`ui/menu.ts` is the right-click menu, and it is also the renderer every other
menu in the app is drawn by. An array of plain entry objects goes in (`label`,
`icon`, `check`, `sep`, `sub`, `danger`, `action`, plus `swatch` for a row whose
subject is a colour and `range` for the one row that is a dial), and a placed
panel comes out, walked by the arrow keys and closed by the listeners
`initMenu()` puts on outside pointerdown, wheel, scroll, resize, blur and
Escape. `openContextMenu()` drops it at a cursor; `openAnchored()` hangs it
under an element. There is one `node`: a right-click and a flyout can never be
up at once, because the capture-phase pointerdown that closes on an outside
press fires before either could open the other.

The toolbar's hover flyouts are the second caller. Three buttons on the bar (four
now, with Join) had a choice behind them that was not on the bar (Arrange used a layout picked in
the settings panel, Note used a counter in `import/drop.ts` that nothing could
address, Colour opened a picker on grey), and dwelling on one of them now
brings the choices down under it. `ui/flyout.ts` holds the timing, the anchoring
and the lists, and nothing else; the `FLYOUTS` table maps a `data-cmd` to
the rows it shows, so **a button with a flyout is one entry there**, and a
button without one is a button. The press is untouched in every case: hovering
Arrange shows the layouts, clicking it still rearranges. It binds only
under `(hover: hover)` and ignores `pointerType === 'touch'`, because Note and
Colour are on the phone's tier and a tap there has to add the thing.

Two more callers, both later. `cmds.moreTools` hangs an anchored menu under the
phone toolbar's **More** button: a tap and not a hover, which is why it is a
command opening `openAnchored()` and not a fourth `FLYOUTS` entry. And the Feed
opens the item menu on a right-click or a hold, through
`openContextMenu(..., { mobile: true })`. That flag takes rows away and never
adds any: about a third of the item menu is spatial (z-order, sizes, zoom, a
note placed *here*, a fence), and the Feed throws every computed position away.
It is a flag on the existing rows rather than a second entry list, because two
lists of one menu drift the first time only one is edited, which is the whole
argument for there being one `ui/menu.ts`.

One thing to know before adding a seventh module here. `commands.ts` takes
`resetAppearance` and `setWhimsy` as arguments rather than importing them:
`ui/appearance.ts` is one of the three modules that touch a browser global at
import time, so importing it would make `commands.ts` unloadable without a DOM
and cost the fourth exemption in `tests/imports.test.js`. Same injection shape
as `setAssetNameLookup()` and `setPrompt()`.

---

## The sidebar is a table

`index.html` carries a head, an empty tab strip and an empty body; **every
control in the panel is a row in `ui/settings-schema.ts`**, built by
`ui/panel.ts`. A new setting is one entry there: id, tab, section, type,
`get`/`set`, and `when` if it only applies to one layout.

Three tabs (Board / Look / Settings, whose id is `system`), always opening on Board. `advanced: true`
sinks a control into its section's fold; `when` is *absence*, not disabling.
`external: true` means another module owns the behaviour and the builder only
makes the element under the id that module looks up. `ui/appearance.ts` (whimsy,
palette, the three token hosts) and `ui/sidebar.ts` (the board name) both predate
the builder and are handed their elements. The name field's behaviour is
`ui/board-title.ts`'s (`wireTitleField`/`paintTitleField`); `ui/sidebar.ts` only
points them at `#board-title`, because the masthead panel has the same field
under `#header-title` and one rename has to show in both. The panel is built **once**, before
those modules run, and repainted; it is never rebuilt, because they hold their
nodes.

A row's *shape* comes from `ui/controls.ts` (`field()` and `fieldStops()`) and
not from whoever is building it. `ui/panel.ts`, `ui/appearance.ts` and
`ui/mobile-header.ts` all call them, because the CSS pins that structure exactly
(`.field > span` is the flex head, `.field output` the readout,
`.field-picker` draws its own chevron), and a fourth site hand-building the
three elements gets a row that is very nearly right. **A new control *type* goes
there; a new control *instance* goes in the schema.**

### Chrome that is not in the panel

`ui/toolbar.ts` is the bar that says a board is made by putting things on it:
files, a note, a colour, a link, stickers, and the pen where it is switched on;
then Join and Arrange, then Find.
Every button on it carries a `data-cmd` and this module resolves it
against `cmds`, exactly as `ui/sidebar.ts` does for the panel; a tool is a button
in `index.html` and an entry in `commands.ts`, and nothing here hears about it.

It is one component on two layouts, not two. Top-centre on a desktop, because
both side edges are spoken for by the panels and the whole bottom edge is the
drawer, the history pair, the zoom cluster and the player. On a phone it collapses
to a handle in that bottom row (where the old `#add-bar` was, whose `data-add`
one-off it absorbed) and opens upward into a second tier, with the player
stepped up to a third. The tier is wider than the handle: the handle shares its
row with the drawer and the history pair and has to clear them, the tier has a row
to itself and spans the whole foot, which is what pays for the words under the
icons: Files, Note and More, which holds the rest. Held sideways the foot has room
for the bar itself, so a board shows it there with no handle: Files, Note, Join,
Arrange, Find and More, by name where they fit; only the Feed keeps the handle. **`#toolbar` must stay before `#nowplaying` in `index.html`:**
the rules that move the player are general sibling combinators.

That constraint now has a twin pointing the other way, and the pair is worth
reading together because neither is reorderable. **`#tour` must stay *after*
`#nowplaying`**, for the identical reason at the identical cost: the rule that
lifts the tour bar clear of the player is also a general sibling combinator, and
those only look forward. So the player has to be able to see the toolbar from
where it stands, and the tour bar has to be able to see the player from where it
stands, which fixes all three in one order. Getting either wrong breaks a layout
silently, the first only on a phone, the second only while something is playing.

The one thing it owns beyond wiring is the connector tool's armed state, which
is the app's only mode. See *Connections* below.

`ui/nowplaying.ts` is the bar along the foot that comes up when a clip starts:
the transport again, pinned to the glass, so the thing making a noise can be
stopped by whoever is listening rather than by whoever can find its card. It
carries **play/pause, the playlist, a volume, close and a seek line**, and few
buttons is deliberate: shuffle, previous, next, repeat and the volume slider
all sat here once, which made the bar a second copy of a transport that already
exists in the playlist window, next to the list those buttons act on. Next is
back for a track that is in a list, and only then: beside a name with nothing
after it, it moves you through something you cannot see. Close is not a transport control and stays; it is the only way to
put the bar away. It keeps playing off-screen because `sounding()` in
`canvas/items.ts` exempts the one card making a noise from the cull; removing a
media element from the document pauses it, so before that a pan stopped the
music.

**A track that ends hands over to the next only while the playlist is open.**
`canvas/playlist-queue.ts` takes the predicate by injection (`setAdvanceGate`) rather than
importing it, because the answer is "is the playlist on screen" and `canvas/`
sits below `ui/`, the same one-way seam `setAssetNameLookup` and `setPrompt`
use. `ui/nowplaying.ts` supplies it, because the full player is a lens on Mobile
and a floating window on the Desktop and this is the file that already knows
both. The
gate is read when a track *ends*, so closing the playlist mid-track stops the
queue at the end of it and opening it lets the queue carry on; there is nothing
to arm. Only the automatic hand-over is gated (a Next press is somebody asking),
and repeat-'one' is left alone, since replaying one track is an instruction
already given about the track you chose rather than moving on to another.

The volume is the one of those five that came back, and it is on the bar. The
Mobile Playlist lens carried a transport of its own for a while (seek,
prev/next, repeat and a level, in a panel between the header and the list), and
that panel was the thing on the surface you had to scroll past to reach the
music. It is gone: the lens is a header with Play and Shuffle over a track list,
`#nowplaying` is no longer hidden under `data-feed-lens`, and the bar at the foot
is the one player on the phone. So the level lives in the bar and the Desktop
window still has none, which is the same reasoning it always was: a level is a
property of the room rather than of a list, and it belongs where the sound is
stopped. `volumeLocked()` guards it, because a slider iOS ignores is a control
that lies, and the row is not built at all rather than built and disabled.

The slider is not linear. `HTMLMediaElement.volume` is amplitude, hearing is
closer to logarithmic, and a fader wired straight through has its whole useful
range in the top third of the travel. `sliderToVolume()` and `volumeToSlider()`
in `canvas/audio.ts` are a square law and its inverse: half travel is −12 dB,
a little under half as loud. They sit with the number rather than with the
control, on the grounds that the curve is about ears and not about where the
slider happens to live; what is stored is still the amplitude, so the change
moved every thumb and no levels.

`ui/tour.ts` is the board read as a sequence of stops rather than as a surface.
`board.tour` (the itinerary, top-level in the `.mbrd` beside `connections` and
`audioOrder` for the same reason both of those are) existed end to end with
nothing consuming it; this is the runner, a camera move per stop and a bar saying
where you are. It is in `ui/` rather than `canvas/` on the one test that decides
that: it builds chrome, and `canvas/` never does. The commands that open and step
it are in `commands/view.ts` with the other journeys, and the one that puts a
card *on* the tour is in `commands/item-meta.ts` with the tag writes, which is
the same line those two files already draw between what you are looking at and
what the board says.

**Which stop you are on is not board state and there is no event for it.** The
file carries the itinerary, because that is a thing somebody made; the position
in it is a fact about a reading session (the same status as the Feed's scroll
offset), and writing it would make opening a board a change to it. The stop list
is also resolved live through `byId()` on every read rather than held, because a
tour running while cards are deleted is exactly the window in which `board.tour`
and the board disagree.

**Desktop canvas only, and it says so rather than failing quietly.** `vp.fit()`
opens with an `isMobile` branch that ignores its items entirely (the Mobile
camera is not free, the zoom follows the column count and the pan is a scroll),
so a tour there would light the bar, step the counter and never move. It declines
with a toast the way `lockZoom` does. The fit is capped near `BASE_ZOOM * 1.5`:
the default cap is 500%, at which a stop on a sticker fills the screen with one
object and the board vanishes. It is also deliberately absent from `ui/idle.ts`'s
fade list, because looking at one stop for fifteen still seconds is the normal
case and a faded control takes `pointer-events: none` with it.

`ui/credits.ts` is the sheet the footer's Credits button opens: a plain module
beside `ui/dialog.ts` rather than a fourth mode inside it, because it asks
nothing and resolves to nothing, so none of `ask()`'s queueing applies. Its
markup is static in `index.html` for the same reason `#ask`'s is, and it shares
every `#ask` rule that is about being a sheet. The faces on it are committed
files under `assets/img`, not GitHub URLs: fetching them would make it a fourth
thing reaching outside, for decoration, on the screen about the people who wrote
the rule.

`ui/search.ts` is a palette over the canvas rather than a field in the sidebar
(a search you have to open a drawer to reach is one you stop using), and it exists
because an infinite canvas can lose a thing that is saved and intact, four
screens away at last week's zoom.

`ui/idle.ts` fades the controls on the glass (the corners, the toolbar, the
timeline strip, the player) after fifteen seconds of nothing, never while the
sidebar is open, and brings them back on any sign of life; waking too eagerly costs nothing, being invisible when somebody reaches for a
control costs everything.

`canvas/mobile-frame.ts` positions the Mobile sheet and masthead in screen space
itself, because doing it the old way (custom properties written onto `#viewport`
every frame) invalidated the computed style of all of `#world` beneath it.
**Inherited custom properties on an ancestor of `#world` are a whole-board cost;
keep new ones off it.**

---

## Quality is not board state

`quality.ts` sits in the base layer beside `measure.ts`: one dial (Light /
Balanced / Full) resolving eight flags that `canvas/*` reads: `motion`,
`shadows`, `blur`, `anim`, `grain`, `hires`, `sharpness`, `build`. Full is the
default and is exactly what shipped before it existed, so the numbers in
`PRESETS.full` are the constants they replaced (`DISPLAY_MAX`, `BUILD_BUDGET`).

`grain` and `hires` were the last two added, and they are worth reading as a
pair because of how they were found. Light was reported as no faster than Full
on Android, and the reason was that the dial could not reach either of the two
things a *moving* board actually paid for on a phone. `#grain` was a
window-sized layer that multiply-blends with the page behind it, repainted whole
on every frame of a pan or a zoom; the compositor carries it now
(`canvas/grain.ts`), and the flag stayed.
`canvas/hires.ts` swaps a zoomed-in photograph to its untouched original, which
is ~48 MB decoded (it is decoded aside first, so the card is never blank), and its
threshold is deliberately pinned to Full's copy size at every stop, so on a
screen at `devicePixelRatio` 3 an ordinary card crossed it at ordinary zoom and
Light could do nothing about it. Both are off at Light now, and both are on at
Balanced, which is defined as costing nothing on a board standing still: a
composited grain layer and a swap that only happens to a card somebody has
zoomed right into are both free until the board moves.

There were seven. `threads` went when the web stopped being computed on every
drag frame: a flag that had been a real trade became a switch that silently hid
lines somebody had drawn, which is a missing feature rather than a quality
setting. Worth remembering as the shape of the question: a flag here has to be
work the board can afford not to do, never work the user has already done.

It is stored **per device** in `localStorage`, never in the `.mbrd`: how hard
someone else's phone should work is not a property of your board. `ui/quality.ts`
writes the level and four flags onto `<html>`; most of the CSS half is in
`assets/css/quality.css`, which must stay the last stylesheet loaded, since
`[data-quality]` and `[data-whimsy]` have identical specificity.

---

## Two layouts, one board

Desktop and Mobile share **items** and differ in everything spatial. `board`
carries `layouts` (mode → geometry per item), `layoutSettings` (mode →
settings), `arrangements` (mode → name) and `sharedAppearance`; `board.settings`
and `board.arrangement` are the *active* mode's, rebuilt by `setBoardMode()`.
`board.layoutMode` is local UI state and is deliberately not persisted, so a
phone and a laptop each remember their own choice.

A fence is the one thing that crosses that divide as a *shape* rather than as
geometry. On Mobile it becomes a full-width band with its members packed as a
contiguous run beneath it, which is the honest translation: `arrangement` there
names an order, not a shape, and a run is an order. `mobileRuns()` decides the
sequence: a run ranks where its earliest member does, and loose cards between
two fences in the order form a run of their own, so fences and loose cards
interleave and neither goes first. `packRuns()` in `layout.ts` packs each run
against everything already placed, so a band is a barrier and nothing from a
later run can climb into a gap in an earlier one. The Feed reads the same runs
(`feedRuns()` in `ui/feed.ts`): a fence's name heads its cards across the wall,
and each run starts below the whole of the one before. Nothing on Mobile or in
the Feed writes membership: fencing happens on the canvas. **A board with fences is repacked whole whenever `completeLayout()`
runs**, because a fence drawn on Desktop would otherwise arrive as a lone band
with its members still scattered up the column; the cost is that hand-arranged
Mobile positions do not survive a mode switch on such a board, and a board with
no fences is untouched by any of it.

`layout-settings.ts` is the pure split: `splitAppearance()` / `mergeAppearance()`
send palette and typography tokens board-wide, with whimsy and the dark theme,
and keep the corner radius and the grid layout-local. Paper is Desktop-only. Adding a setting means
deciding which half it belongs to. `research/docs/layout-settings.md` is the reference,
and the `.mbrd` schema keeps top-level `items`/`settings`/`arrangement`
describing Desktop for older readers.

---

## Coordinates and rendering

World space is float, origin at board centre, **+y up** (maths plane, not screen
space). That sign flip lives in `canvas/viewport.ts` and `canvas/items.ts`
`place()` only; nothing else should think about it.

`#world` is one absolutely-positioned layer moved by a single
`translate(...) scale(...)`, so pan/zoom composite on the GPU and native
`<img>`/`<video>`/`<audio>` keep working. It is a layer only while the view
moves: `_pin()` holds it at one raster for the length of a gesture and lets go
when it settles. On a phone it is also laid out four times life size and shown
that much smaller (`LAID_OUT`). Chromium stores a held layer at no less than its
own size, which outgrew the WebView's memory, and cards blinked out mid-zoom.

**Every line drawn inside `#world` is measured in screen pixels, not world
pixels.** A line authored in world units is scaled by the layer transform, so at
half zoom a one-pixel border is asked to paint half a device pixel and each of
its four edges rounds independently: a card comes out with a left and a top and
no right or bottom, and changes its mind as you pan. So `#world` derives
`--board-hairline` (`--hairline × --iz`) and everything on the board reads that
instead. *Derived*, not redeclared: `--hairline` is on `ui/look.ts`'s `TOKENS`
list, and a declaration for it **on** `#world` would outrank anything a `.mbrd`
writes inline on `:root`, silently taking the control away from every item.

**Only the width.** A card's inner rule (`.card::after`) sits at
`--card-rule-gap` in *world* units, because that gap is ornament printed on the
card (like its padding, its type and its corner) rather than chrome laid over
it. Deriving it too pins the plate rule a constant number of screen pixels from
the edge, so zooming in walks it into the ring and a ruled card reads as one
doubled outline.

The width has a second, narrower derivation at Harsh only: there
`--board-hairline` rounds down to a whole device pixel (`--device-px`, below).
That belongs to the one tier where `--item-shadow` is `none` and the ring is the
whole elevation model. Applied to every tier it costs a 150% display a third of
every line's coverage, which on Middle's 16%-ink border and Softish's pale
`--rule` is the difference between a drawn edge and no edge.

Width is only half of a one-pixel line, though. The other half is **position**,
and a card's four edges land at four unrelated positions *between* device pixels,
so the same one-pixel border reads black on one side of a card and grey and
twice as thick on the other. At Middle a drop shadow hides it; at Harsh, where
the ring is the entire tier, it is the only thing on screen. Thickening the line
only trades an uneven hair for an even beam, and is not the fix.

The fix is `deviceSnap()` in `canvas/items.ts`: each item is nudged by under a
pixel and scaled by under a part in a thousand so its **drawn** box begins and
ends on whole device pixels, and everything measured from that box (ring, inner
rule, caption plate) comes along. It rides `transform` (which nothing
transitions and which costs no layout) and runs on the settling frame, not per
frame, via the same `vp.onChange` listener as the cull. Two things make it mean
its most: the width should be a whole number of device pixels, which is why
`--device-px` rounds against a `--dpr` published by `canvas/viewport.ts` (125%
and 150% display scaling otherwise put a quarter-pixel of grey down one side of
every line; Harsh takes that trade and the other two tiers do not, above), and
the card must not be rotated, since a leaning edge crosses pixel
rows along its own length and has no crisp case at any position. That is why
Harsh stands its cards up. **An item's drawn box is therefore up to one device
pixel off its stored box**; resize arithmetic, the marquee and everything saved
read `item.x/y/w/h`, the same bargain the resting tilt already strikes.

`canvas/grid.ts` paints the grid in *screen* space on `#viewport`, not inside the
transformed `#world`, which is why it stays hairline-crisp at any zoom, and why
it repaints on every view change. It is a `<canvas>` at every level: dots at
Softish and Middle, crosses at Harsh. Below Full quality a CSS stand-in carries
the marks while the view moves (`holdGrid()`), and the canvas comes back at rest. Spacing is quantised in powers of
two so zooming out never degenerates into a solid fill.

### Culling, and two memory ceilings

`canvas/items.ts` culls: nodes outside the viewport (plus `CULL_MARGIN`) are
detached, then either kept (media mid-playback, so a video survives leaving the
screen) or discarded. Which items are near the screen is answered by
`canvas/spatial.ts`, a uniform grid over world space; the scan used to be
O(all items) per view change, redone every frame of a zoom. **Assume an item's
node may not be in the DOM; `ensureMounted(id)` is the way in.**

New nodes are built a few a frame, the nearest to the middle of the view first.
As a board opens they fade in in that order (`openItems()`), each once its picture
can be drawn and none before a nearer one.

Culling bounds how many nodes exist; two more modules bound what each one costs,
and both are memory ceilings rather than polish:

- `canvas/display.ts` mounts a copy capped at ~1200px on the long edge instead of
  the stored original: a decoded bitmap is `naturalWidth × naturalHeight × 4`
  however small the card is drawn, so one phone photograph is ~96 MB and a board
  framed by zoom-to-fit is what kills the tab on iOS Safari. The original is
  untouched and is still what Export writes.
- `canvas/stills.ts` is the same idea for time: past a zoom threshold each
  animated GIF's *current* frame is painted into a static twin and the two are
  swapped, because a browser gives no way to pause an `<img>`.

**One detail rung.** `farZoom` and `thumbZoom` in `canvas/viewport.ts` are the
same number: 0.4, and 0.55 on a small touch screen, since the same zoom factor is
a smaller card on a phone. `tests/layout.test.js` asserts they agree. Full
quality is the exception: it keeps a photograph itself down to 20%.
`#world.zoom-far` is the class the rung writes.

**Below the rung a card stops drawing its body and draws what it is instead.**
Captions, bars, shadows, video controls, model stages and embed frames all switch
off out there, and for most types what was left was the card's own contents
rendered at three pixels a line, a smear of grey on every card at once, on the
one view whose purpose is to show the shape of a board.

There are two rungs, and each is a different *kind* of answer rather than the
same answer at a different size:

| | zoom | what a card is |
|---|---|---|
| detail | ≥ 40% | the card, as built |
| index | 40 – 10%, the furthest out there is | what it is, and what it is called |

**The index rung splits on one question: is there anything to look at?**

- **A text file**: the same card, only smaller, with no label. The maintainer
  compared both for every type on 2026-12-25 and kept the label for all but this
  one. Its inner line thins with the card below 40% (`items.css`), and its name
  stops being readable, which was accepted.
- **Nothing to look at** (link, generic, audio without cover art, a model with no
  still): the card becomes a *specimen label*: the extension in accent caps at the
  head, a hairline under it, the name set large beneath in up to three lines. That
  is the card's own anatomy (kicker, rule, name) at the card's scale rather than
  the stylesheet's.
- **A swatch**: itself at every zoom, its number included.
- **A picture** (image, video, a sleeve): the picture, edge to edge,
  and nothing else, but for the mat a Softish photograph is printed on. A
  photograph is its own name at any size, and a plate across
  the bottom of one is a caption on something that did not ask for one.
- **A note**: its tint and its opening line, set large, centred in the sheet. No
  kicker and no rule: a sticky is not a specimen. A note's name *is* its first
  line (`drop.ts` takes the first forty characters), so this costs nothing.

The structural idea, and why the two are not unified into one plate: **where the
name sits tells you whether there is anything to look at.** A label above paper,
nothing at all over a picture.

The rejected alternatives are worth keeping. A headline *centred* in the card
turned every card into a tile with a title in the middle of it, and a board of
those reads as a contact sheet of buttons. A *nameplate band* across every card's
foot fixed the smear and left the real problem standing: six types all became the
same blank white rectangle with a small name at the bottom, and the card's own
type mark was thrown away at exactly the zoom where three letters beat thirty.

Two things about the wiring are worth reading twice.

- **One element draws all of it.** `canvas/items.ts` builds one `.far-head` per
  card carrying two children (`.fh-kind` and `.fh-name`), and `items.css` styles
  it two ways. Restyling each renderer's own head sounds truer to "the same card,
  larger" and is not: a text card has no `.card-icon`, a model card is a
  `.title-card`, and a swatch is neither, so one rule per type would be six rules
  and an invitation for the seventh renderer to forget. `wantsHead()` is which
  cards get one; `farKind()` is the word above the rule: the extension in
  preference to anything else, the type word as fallback, empty for a note.
- **The size is in screen units, capped against the card.** A type size that is a
  share of the card shrinks *with* the card as you zoom out, so the further out
  you go the less readable the one thing you are meant to be reading; that was
  tried and drew a 180-unit card's name at under seven screen pixels. So it
  multiplies by `--iz` like every other piece of item chrome, and the cost is one
  relayout that `IZ_STEP` already paid down. The cap (`--half-h`, written by
  `placeBox()`) stops a small card wearing type taller than itself.

Audio without a sleeve is the one card that keeps something under its head: the
play button is worth hitting from across a board, so the head takes a fixed slice
off the top (one line of name, not three), and the button centres in what is
left. `--ix-head` names that slice once for both.

### Connections, input, and item types

Lines between cards are **drawn, not derived**. `board.connections` is a
top-level list of unordered item-id pairs, top-level because a connection is
between *items*, and items are shared across both layouts while geometry is not.
Three modules divide the work:

- `web-route.ts` (pure, top level) decides where a line runs: an orthogonal path
  that goes around the cards in between rather than through them. Not a grid
  search: world space is infinite and float, so any fixed cell size either
  misses real gaps or explodes. The lattice is built from the obstacles' own
  edges, pushed out by a clearance, and A\* runs over it with a cost of distance
  **plus a penalty per turn**. That penalty is the difference between a diagram
  and a staircase. Obstacles are handed in; this module never reaches for the
  spatial index or the board.

  **A fence is in the way too, unless it holds an end.** `obstaclesFor()` hands
  over every other card and each fence with neither end's middle inside it, so a
  line passes round a region it has nothing to do with and goes into one it is
  joined to. Where there is no way round, the line crosses the fence rather than
  being given up: only a card may stop a pair from being joined.

  **It concedes room before it concedes the route.** A straight line is not a
  failed route: it is the thing this module exists to stop drawing, since it
  scores through every card between the two ends. So a search that finds nothing
  is retried at a third of the clearance, then at none of it (hugging the edges,
  where only real overlap blocks), and finally with the cards that lie *on top
  of* an end dropped from the obstacle set, the one case margin cannot answer,
  because nothing can be routed around a card that is on top of the card being
  routed to. A lattice too large to search sheds its furthest obstacles until it
  fits rather than abandoning the route.

  **And then it concedes the face.** Every rung above runs on the pair of faces
  the dominant axis picked (`anchorsFor()`), and that choice is made before
  anything has looked at the board, so a card parked flat against one of those
  two faces used to fail the whole ladder while three open sides sat there. That
  was the common way a line ended up drawn behind something. There are four
  anchors per end now, ranked, and the fifteen other pairs are tried when the
  ladder is spent: the cheap two-bend L on all of them, then the lattice search
  on as many as `MAX_FACE_SEARCHES` allows, because by then each search is a real
  cost.

  And when even that finds nothing, **the pair is marked and not disguised**. The
  router hands back a plain two-bend elbow with `blocked` set, and
  `canvas/web.ts` draws a straight red dashed line between the two in its place
  (`.web-blocked`, one path for all of them). An elbow through a card used to be
  drawn as though it were a route; a state worth marking as a failure has to look
  like one. `mbrd.joins()` prints each verdict.

  What is worth knowing is how nearly unreachable that last resort now is:
  sixteen ways out, at no clearance at all, every one of them shut. That is a
  card lying on top of one of the two ends (a route that is not passing it but
  arriving under it), or a lattice that had to shed the card doing the blocking.
  Nothing else on a board the lattice can hold.

  `CLEARANCE` is the room the search keeps off a card: 22, with 32 the ceiling
  before two margins close the gap between neighbours a grid step apart.

  **Lines still cross freely and no longer lie on top of each other.** Another
  line is never an obstacle: a crossing costs nothing and never will, since that is
  what every diagram in existence does. What reads as damage is *coincidence*:
  two routes running the same corridor do not read as two lines, they read as
  one that is somehow heavier, and the second one is invisible work. So a
  lattice edge lying along a line already drawn simply costs more to travel
  (`OVERLAP_COST`, charged by the length of the overlap, so the price does not
  depend on how finely the neighbourhood happens to be latticed). Nothing is
  refused, so no route is ever lost to it. The lines to avoid arrive through
  `opts.avoid` from `canvas/web.ts`, which is the half that knows there is more
  than one line, and it is order-dependent by construction: a line settled
  earlier in the pass is avoided and one settled later is not. The alternative
  is rerouting the whole board whenever anything moves, which is the rule that
  module exists to keep.

  **Every line leaves and enters at the middle of a side.** Lines sharing a face
  were once spread across it; that is gone, and `routePass()` hands out no slots.

  **The shape of a route answers the whimsy axis**, through `opts.shape`; the
  router reads nothing, so `canvas/web.ts` hands it down. At Harsh the obstacle
  lines are quantized outward to the board's own `baseStep()`, so a turn round a
  card lands where the cards are standing (Harsh snaps them there; see
  `axisMoved()`); the middle draws the square route with rounded corners; at
  Softish the line is one natural curve where that clears every card, and
  otherwise the square route **string-pulled** (drop each turn whose neighbours
  can see each other through the same blocks) and drawn as a spline. Softish
  searches with the *clearance raised*: a curve cuts inside the corner it rounds,
  and a corner is exactly where the path is hugging a card, so the room the curve
  will take is bought before the search rather than out of the card after it. The quantized attempt is a rung above the concession ladder, so the
  first thing given up is the lattice and not the clearance.

  The open set is a binary heap. It was a linear scan for the smallest `f`,
  which is quadratic in the open set: affordable for one search over a couple
  of thousand nodes, not for four, and it was what really bounded
  `MAX_OBSTACLES`. That cap is 40 rather than 24 now, and sits where the lattice
  puts it rather than where the queue did.
- `canvas/web.ts` draws them, and owns the performance rule the feature lives or
  dies by: **nothing is routed while anything is moving.** A stored route is kept
  exactly as long as both of its ends are where they were, so a card being
  dragged trails straight lines for the length of the gesture and a pass over the
  routes runs once the hand comes off. Nothing about a path is ever stored: it
  is a function of where the cards are now, so there is nothing to invalidate.

  Except the look. `look()` is where a `data-whimsy` attribute and the board's
  grid step become the router's three arguments, and because a route is cached on
  its two end boxes, moving the slider changes no signature and would leave every
  line carrying the shape it had at the old level. `reshape()` is the answer, on
  the `settings`/`appearance` event: drop each `routed` flag, keep every line.
  Not `resetWeb()`, which releases the settled set as well and would make the
  whole board blink on a slider move.
- `web-graph.ts` is what this used to be. Its minimum spanning tree drew the
  board's web automatically, and it survives as the **generator**
  (`cmds.connectSelection`): run once on demand over a selection, it emits real,
  stored, editable connections that then route like any other. So its
  no-crossing guarantee stops being a law the app imposes and becomes what the
  generator happens to produce, and several hundred lines of proven geometry go
  on earning their keep. What did *not* survive is its adaptive governor, which
  timed the spanning tree on every call and solved for the largest board this
  machine could rebuild inside half a frame. Every word of that was about a web
  rebuilt on every frame of a drag; run once on a button press it never had the
  calls to converge, and the number it had effectively frozen at is written down
  as `DENSE_LIMIT` instead. It has no button of its own; `cmds.connectSelection` is
  the whole-board door on `mbrd.cmds`, and the connector tool is the everyday
  one; see below. It is also how a board that had the old automatic web gets it
  back as real lines.

Making one is the app's **only mode**. `ui/toolbar.ts` holds the armed state and
the five-case step (`connectStep`); `canvas/input.ts` asks through `cmds` rather
than importing a `ui/` module, the same seam the title card's pen uses. **A
completed pair puts the tool down, and Shift held on the press that completes it
keeps it armed for the next one**: the run of joins is not gone, it moved onto a
modifier, so the cost sits with the person drawing five lines rather than with
the person drawing one. `disarm` is true on exactly that one line of the step and
nowhere else: a press on empty canvas is "not that one" rather than "stop", and a
refused press (a sticker, which can never be an end) keeps the standing pick,
because a mis-tap must not cost you the card you had already pointed at. Escape
and the button remain the two ways down from anywhere. Arming with two or more
cards already selected does not arm at all: that press asked a whole question and
`joinAll()` gave a whole answer. Exactly one selected still arms, because half a
pair is a question still open, and its toast is the one line in the app that
teaches Shift.

This reverses what the tool did until v0.258, and the reversal came out of a
tester session (`research/old/tester-feedback-2026-08-21.md`): the mode was invisible
enough that somebody in it kept not knowing they were in it. The cursor answers
the other half of that: the tool's own mark, two ends and a line between them,
a data: URL in `canvas.css` rather than a file, so the mode's mark cannot be the
one asset missing at the moment the mode turns on.

**The tool draws while you aim it.** From the moment an end is picked,
`canvas/web.ts` runs a draft path from that card to the pointer (straight while
the pointer moves, routed once it settles, which is the same bargain a dragged
card strikes), and the card under the pointer wears a dashed ring
(`setConnectAim`, the pick's quieter opposite number: a pick survives its card
being culled and rebuilt because it is a decision, an aim does not because it is
where the pointer is this moment). `ui/toolbar.ts` owns the pick and calls
`setDraftFrom`, so disarming, completing a pair and Escape all put the line away
without knowing they have. The draft lives here rather than in the input
pipeline because `canvas/input.ts` holds exactly one active gesture and a draft
is not one, the same reason the hover highlight is read on `#viewport`.

**The selection is read at the moment the tool arms**, once, and never again
while it is armed: what a press means must not depend on what happened to be
picked three presses ago. Two or more cards selected is the generator's question
rather than the tool's, so pressing the button runs `threads()` over them and
lands a set of lines in one undoable step; exactly one selected is half a pair,
so it becomes the picked end (`setArmed(on, from)`) and the next card completes
it. Either way the tool arms, because what follows a join is more joining.
Furniture, riders and fences are out of the pool at both doors: one `joinable()`
predicate in `commands.ts`, since a line to a hint, to a note stuck on its host,
or to a region is a line to no particular card.

**A line can be pointed at, and it is not a selection.** A press on bare board
that lands on a connection marks it (`cmds.pickConnection`); the mark stays lit
after the pointer moves on, Delete removes it when no card is selected, a double
click asks for its label, and the right-click editor is unchanged. It is
deliberately *not* a member of `selection`, which is a set of item ids that
band-select, group drag, arrange, align, delete, the trash and the sidebar count
all assume; widening it would put an "is this an item" clause in every one of
them to make one line clickable. One key in `canvas/web.ts`, beside the hover it
is the deliberate half of.

`ui/conn-chip.ts` is what the mark is worth: five icon buttons pinned over the
line's own midpoint (`activeConnectionAnchor`, `polyMidpoint` again, so on a
route that bends round three cards the chip is *on* the line). Arrows and dash
are cycles whose icon is also their readout, then label, then a way through to
the menu, then remove. It is not a second editor (colour and weight are a
choice from a list, which is what the menu is for), and it has no dismissal
logic of its own: the mark going away takes it, and every path that drops the
mark already runs through `canvas/input.ts` and `cmds`. It follows the line on
two signals, because one is not enough: `onActiveConnectionMove` covers an edit,
a reroute and a dragged card, and `vp.onChange` covers the pan `paint()`
deliberately returns from without redrawing.

**A card's drawn lean is part of its box here.** Cards rest crooked at Softish and
Middle (`--item-tilt` × `--tilt-max`, up to 3° and 1.5°) and that lean is presentational, so
it is not in `item.rot`, which meant a route ended on the *untilted* box, and a
tilted card's corners stick out past it, so a line's last few units sat under the
picture. Invisible, until the hover lift moved the card off it and left a stub in
the gap. `cardOf()` adds each card's own lean to its rotation, so a line stops on
the edge that is drawn. `drawnTilt()` is the tier's most, and nothing at Harsh, on
a snapped board or with Tilt cards off; a fence never leans.

**What a line can say** is its third element: `dir`, `style`, `label`, and now
`color` and `weight`. All five are *names* validated against closed lists in
`connMeta()`, resolved to tokens by one CSS rule each: this object arrives out
of somebody else's file, and a value that reached a stroke would reach the
CSSOM. Defaults are omitted, so a plain connection is still `["a","b"]` on disk
and no version bump was owed. A line with meta already leaves the bulk path for
its own element in the decoration layer (one shared `d` can only carry one
stroke), so colour and weight cost nothing structurally.

**Selecting or pointing at a card lifts its own threads.** The focused subpaths
are drawn a second time into `.web-focus` over a bulk path the `is-focused` class
dims, which is one extra `d` string while a focus exists and nothing stored at
all. Two triggers, and the precedence is the rule: a selection wins, and the
pointer speaks only when there is nothing selected to drown out. Hover is fenced
twice (ignored while a gesture runs, since a pan drags the whole board under the
cursor, and ignored whenever anything is selected), and the opacity transition
does the rest. Whether anything lit is counted over *every* line on screen and
not off the bulk path's string: a styled line is its own element in the
decoration layer, so a card whose connections all carried a colour used to light
an empty string and dim nothing.

**And the board behind them steps back.** The threads dimmed among themselves
while the cards carried on at full strength, so a lift meant to say "this and
these three" was three lit lines over forty photographs, and the loudest thing
on a board is the board. `setBoardLift()` (`canvas/items.ts`) puts everything the
lines do not involve to **0.6**: not the threads' 0.18, because a hairline at
0.18 is a line going quiet and a photograph at 0.18 is gone, and a board that
emptied and refilled as the pointer crossed it would be two documents flickering
rather than one. What stays lit is the hovered card, the cards its lines reach,
and `stuckFollowers()` of both: a sticker is a remark about the card under it,
and dimming one over a lit host takes the pile apart. Written as one class on
the root plus `data-lit` on the few that stay, not a class on every card that
goes: `paintFilter()` takes the other shape and is right to, since a filter
changes when somebody ticks a tag and this changes every time the pointer
crosses a card. Guarded `:not(.is-filtered)`, or stepping the board back would
bring every card a tag filter had put away most of the way out again. Pointer
only: a selection has its own language already (a ring and eight grips), and a
board that dimmed on every marquee sweep would be shouting during the one
gesture that crosses the most cards.

The far ends briefly wore **corner marks** as well (the selection's, masked out
of `.item::before` and drawn in `--web-line`), on the argument that a dimmed
board says which cards without saying which bounds. They came out again: a card
standing at full strength among faded ones is already unmistakably picked out,
and the marks were a second voice saying the same thing in the selection's
accent. The dim is the whole of how a far end is said.

**Letting go holds the lifted copy for one transition.** The lift is two things
undone at two speeds: the copy is an attribute and vanished on the frame, the
dimming is a CSS transition and took `--dur-fast` to climb back, so for that
tenth of a second the card's own lines were the *dimmest* on screen and then
rose with everything else. A flash, on exactly the lines the gesture was about.
`heldFocus` keeps the ended focus drawn until the board has caught up with it,
as the id set rather than as the `d` string, since a card can be dragged during
those few frames. Clearing it at the end is invisible by construction: the bulk
path is at full strength by then and the copy is the same geometry at the same
weight. The hold's length is read off `--dur-fast` rather than written down:
the whimsy axis moves it, and reduced motion takes it to a hundredth of a
millisecond.

**The world axes go back with the rest of the lines.** They were the one thing
left at full strength while forty threads dropped to 0.18, not by decision but
because `#axis-ink` is a canvas in screen space outside `#world`, and no
selector aimed at `#web` reaches it. So a board that dimmed everything to show
you three lines kept two full rules ruled straight through the picture. The
answer is a `web-lifted` flag written on the root element on the same line as
`is-focused`, which is the arrangement `data-snap` and `.is-connecting` already
use and the only one available across two stacking contexts. To 0.4 rather than
to the threads' 0.18: the axes are what the whole board is positioned against,
and somebody looking at one card's connections has not stopped needing to know
where the origin is.

**Dangling is tolerated, not prevented.** A connection whose item is gone is
simply not drawn, which is why delete, undo, trash and restore need no
bookkeeping at any of them: the item comes back and its lines come back with it,
because they never left. Pruning happens exactly twice, on the way into a file
and on the way out of one, against the items that file holds: live *and*
binned, so restoring a card brings its lines back.

`settings.web` is still called that. It is the key an older build reads to
decide whether to draw anything at all between cards, and renaming it would open
every board that had the web switched on with nothing between them. It defaults
to **on** now, where the automatic web defaulted to off: an effect nobody asked
for is an imposition, and a line you drew yourself and cannot see is a bug. For
the same reason the quality dial's `threads` flag is gone rather than left inert:
a quality setting that silently hides work the user did is not a trade, and
**connections are not on the zoom detail ladder either**. They used to fade out
across a band above the rung and vanish below it, on the argument that a few
hundred non-scaling hairlines over a postage-stamp board are a grey scribble.
That argument belonged to the derived web: the far view is the only one that
shows the whole graph at once, so it is where a drawn line is worth the most and
was exactly where it used to disappear. What that costs is named in
`canvas/web.ts`: the furthest-out view is the one with nothing culled, so the
`d` string is longest precisely where it used to be skipped.

### Fences

A **fence** is a labelled rectangle, and the cards inside it belong to it.
`fences.ts` holds the relation and `research/docs/mbrd-format.md` holds the schema; what
matters here is that it is `sticky.ts`'s argument with a different predicate:
membership is a fact about where two things are, measured and remembered, never
stored as a list that could disagree with the geometry beside it. Delete, undo,
bin and restore therefore need no bookkeeping, exactly as connections do not.

Seven things about it are load-bearing and none is obvious:

- **The rubber band is the way in.** `canvas/input.ts` reports every marquee that
  was a rectangle somebody drew rather than a modified click (`drewRectangle()`),
  and `cmds.fencePrompt` decides whether there is anything worth offering; the
  offer itself is `ui/fence-prompt.ts`, a button beside the cursor that withdraws
  when the pointer strays ~2.5cm from it. That withdrawal is the design: the
  gesture has already been made, so the offer must cost nothing to decline. The
  band may draw an *empty* region because it has a rectangle to go on; the group
  menu's `Fence these N` may not, and needs two cards, because with nothing drawn
  the selection is the whole of the instruction. `fenceBox()` unions the two
  (the drawn rectangle exactly as drawn, the items with a step of margin), which
  is what stops a fence from opening not containing its own contents, since a
  marquee catches a *card* by overlap. It catches a *fence* only by covering it
  outright (`marqueeHit()` over `itemWithinRect()`): a fence is always larger
  than what is drawn inside it, so under one rule for both, every band drawn
  within a region also caught the region, which counted it in the offer, drew a
  fence unioned out to swallow its own parent, and towed the whole thing when the
  cards it caught were dragged. To take a region, enclose it or press its name.
  While the offer stands, `#fence-ghost` holds the region on the board; the band
  is the marquee's and ends with the gesture, so otherwise the question is asked
  about an area nobody can see. It draws `wouldFence()`, the box the accept would
  actually make, which is why it is not simply the marquee left up: the union is
  larger than the band whenever a card was caught with part of it outside. It is
  screen-space and placed once, because the offer closes on any view change and a
  rectangle that cannot go stale needs no frame loop.
- **It is an item** (`type: "fence"`), not a top-level key like `connections`.
  That is a format decision, argued in the format doc: an older build drops an
  unrecognised top-level key on save and carries an unrecognised `type` through
  untouched. As a list it would have destroyed people's groupings; as an item it
  degrades to a large empty named card.
- **Membership is measured on Desktop geometry and only there.** On Mobile a
  fence is a band with its members packed *beneath* it, so nothing is
  geometrically inside its fence on that layout; measuring there would find
  every fence empty and then save that. The phone reads membership; it never
  computes it, which is also why you cannot re-fence a card from one.
- **Moving a fence does not re-measure; resizing one does.** A photograph's edges
  are incidental to what lies on it and `sticky.ts` says so; a fence's edges *are*
  the fence, and dragging a corner out over three more cards is the gesture that
  means "and these too". `commitGeom()` carries both halves.
- **A resize carries the contents, exactly as a card carries its stuck notes.**
  `startResize()` takes `travelling([id])` as its followers instead of
  `stuckFollowers([id])`, and the per-frame code is unchanged: `stuckPlacement()`
  already keeps a follower at the same *fractional* spot in the box, which is the
  whole of it. So pulling a region in gathers its cards and pushing it out spreads
  them, and a card is *in* a region the way a sticky is *on* a card.
  `travelling()` rather than the members alone, since a note stuck to a card
  inside the region has to come too and neither relation sees that on its own,
  and it is the same set a *move* would carry, so the two gestures cannot disagree
  about what is in a region. Desktop only, for the reason above: on Mobile a band
  is a row of a packed column and its cards are underneath rather than inside it,
  so there is no fraction of it for them to hold. Fractional placement moves a
  nested fence without resizing it, so a nested region's own cards spread further
  than it does and some may be re-measured out of it on release: the cost of not
  scaling a whole subtree. `resetSize` still skips fences: a fence has no size it
  was born at.
- **And it still stops when the contents fill it** (`carryFloor()`). Keeping a
  card's fraction is not the same as keeping it inside: the fraction holds a
  *centre*, and a card is a box whose size does not shrink with the region, so
  past a point the cards sit at the right fractions and hang over the border
  anyway. A card at fraction `fx` needs `w >= hw / (0.5 - |fx|)`, and the binding
  card is whichever asks for the most. There is no corner arithmetic, unlike the
  floor this replaced: the fraction is preserved whichever edge is dragged, so the
  floor is a fact about the box's size alone. Capped at the size the drag started
  from, so a card already hanging out of a region cannot make a grip snap it open.
- **A fence hangs straight.** A lean is a card pinned up by hand; a region is a
  line drawn on the board, and it turns about its own centre, so across two
  thousand units the corners travel far enough that the region visibly disagrees
  with the cards inside it, which keep their own leans. `canvas/items.ts` gives
  it no resting lean *and does not draw one from the bag*, since the
  one-in-three-straight split is a property of the pack; `fences.css` zeroes
  `rotate` outright, which also covers the drag lean and is how the snapped board
  says the same thing. `item.rot` is untouched; that lives in `transform`.
- **A region can be arranged from the inside**, and that is what the canvas menu
  offers when the right-click was inside one: `cmds.fenceUnder(at)` swaps
  *Rearrange everything* for *Rearrange fence*, since a press on a fence's face
  falls through to the board and the board is not what that click was about. The
  name plate is the other way in, through the item menu. It lays the contents out
  in **masonry** whatever the board's arrangement is: the board's arrangement is
  chosen for the shape of the whole, and a region is a shelf, where what you want
  is everything visible at once with nothing wasted between. What the cards go in
  by is still the board's own **Arrange by**. `rearrange()` takes
  it as three options (`name`, `center` (the region, not the middle of its
  contents) and `enclose`), and the last is load-bearing: the layout is bounded by
  nothing, so the region closes around the result inside the same commit, or a
  region that came out not holding its own contents would have them measured
  straight out of it. Closing runs **twice**: once to the cards' bounds, then
  again with `barHeight()` of room added at the top, because a fence's plate lies
  across the top of its box and a block closed to a bare margin puts its first row
  under the region's own name. The second pass is what makes the measurement
  honest: the name is set at `2cqi` of the region's width, so it can only be
  measured once that width is real, and `'geom'` places nodes synchronously. Both
  writes land before the commit, so it is still one undo. Only here: where a fence
  is *made*, the rectangle is one somebody drew and `fenceBox()` takes it as
  drawn.
- **A rearrangement carries a region rather than dealing it out.** `rearrange()`
  lays out fences and loose cards; a fence's contents ride it by the translation
  it took, the way a stuck note rides its host, and are not `driven`, so nothing
  re-measures and nothing can be re-parented. Flat, an arrangement gave every
  fence a slot as though it were a card and its contents slots of their own, and
  since membership is derived, what came back was whatever landed inside whichever
  rectangle: one press of Rearrange took every grouping apart. Fences also sit out
  the lattice re-size for the reason `resetSize` does. Mobile needs none of this:
  `packRuns()` lays the column out in runs already.
- **Every fence is behind every card**, and that is a band in
  `visualStackOrder()`, not a z value, the mirror of the note band above it. It
  used to be arranged instead (a new fence took a z below its members), which is
  true when it is drawn and false the moment anything changes: resize a fence out
  over a card already lower than it and the card was picked up and then hidden
  behind the thing that picked it up. A band cannot drift, because there is
  nothing stored to drift. Within the band fences run largest first, so a nested
  region is never buried by the one around it: z cannot express that (a nested
  fence needs a value under its cards and over its parent, and on a board a whole
  number apart there is none), while area can, because containment already
  requires strictly more of it. Equal areas cannot nest, so raw z still orders
  those and Bring to front still separates them. The band is sunk one further:
  `paintStack()` writes it *below* `#item-shadows` and `#web`, because a fence has
  a face like any other item and card shadows live in one underlay beneath the
  item layer, so a region in the item stack painted out the shadow of every card
  inside it, and read as a page with its cards printed flat on it rather than
  lying on it. Ground goes under the shadows. Both underlays refuse the pointer,
  so passing beneath them costs a fence no hit area. The lines are drawn outside
  `#world` (`#web-plane`, under it), so a fence's *face* is too: its twin
  (`buildShadow()`) hangs in the plane below `#web`, and the item in `#world`
  keeps the name, the grips and the presses and draws no face. A line that goes
  into a fence shows on it, and an export paints in the same order: fences, lines,
  shadows, cards (`layersOf()` in `ui/snapshot.ts`).
- **The face is one calm surface with the name written on it.** `--fence`
  (`fences.css`) is the colour of a region that has none of its own: the card's
  white at Middle and Harsh, a cloth in the palette's own sheet at Softish. It sits on
  the twin, under a `.fence-card` that is clear, or the card's own white hides it
  and the fence's tint with it. Middle has a faint hairline and a softer corner
  than a card's; Harsh a black line and the name in a black tag. The name bar has
  no face but keeps the full width, because it is an unpicked region's only hit
  area. At
  **softish only** (`[data-whimsy="0"]`) `.fence-card::after` lays the grain tile
  of `#grain` over the cloth as its weave and `::before` stitches round it; both
  fade out between 40% and 30% zoom, worked out from `--iz`, and leave the flat
  cloth. `paintFence()` (`ui/snapshot.ts`) draws the same face for an exported
  picture, without the weave and the stitching.
- **On the grid it is drawn past its box**, by `--fence-out`, so its border goes
  round the cards along its edge instead of ending on the same line as them. Only
  the drawing grows: `item.w` and the lattice know nothing of it, so an older board
  gets it too and snapping off takes it away. It stays under the seam between two
  cards: the border all but touches a card in the next cell and never goes under it.
- **A fence is picked first and moved after**, with a mouse as with a finger. A
  click on its body or its name picks it and a drag pans; once it is picked, a
  drag anywhere on its open body moves it (`pickedFenceAt()` in
  `canvas/input.ts`, by the point, since the body still refuses the pointer).
- **The interior takes no presses**, and the rule that says so is on `.item`, not
  on `.item-body`: `.item` is what takes a card's presses and the body is already
  transparent to them for every type, so the first version of the rule was a copy
  of the one it meant to overturn and a region went on swallowing every
  empty-space gesture it covered. A fence is large, and a large card that
  swallowed clicks would end "drag empty space to pan" over most of the board. The
  name plate and the resize grips take the pointer back (a descendant set to
  `auto` is hit inside a `none` ancestor); the plate is the whole of its hit area.
  It is also the one label set at the
  *region's* size rather than a card's (`clamp(10.5px, 2cqi, 24px)`, the same
  container-query trick the Desktop title card uses), the one that survives
  `#world.zoom-far` (**plate and label both**, since the label lives inside the
  plate and unhiding a child of a hidden parent buys nothing), and the one with a
  default name, because zooming out to find your way around is the moment a
  region's name is what you came for, and because a hidden plate is a region with
  no hit area anywhere on it.
- **The band's offer stands down inside a region.** A rubber band drawn within a
  fence is how you reach for part of what is in one, so when everything it caught
  is already in the same fence `cmds.fencePrompt` opens nothing (`sharedFence()`):
  the grouping it would propose already exists, and the button lands where the
  hand is about to reach for the cards it just selected. Cards from two regions,
  or a band that swallowed the fence itself, still offer. Making a *nested* region
  from part of one is what this trades away, and it keeps the group menu's
  *Fence these*.

Two relations now answer "what travels", and they have to be closed over
together: a note stuck to a card inside a fence travels with the fence, which
neither can see alone. `travelling()` in `layout.ts` is that fixed point, beside
the geometry writes it feeds rather than in the gesture that first needed it,
because a third reading of the two relations is exactly what it exists to
prevent. Both halves go one way only, down: to riders and to contents, never to a
host or to the region around one. `canvas/items.ts` reads it for the **hover
lift**, so the group that rises under the pointer is the group a drag would pick
up: point at a region's name plate and its cards lift with it; point at one of
those cards and the region stays put. They meet again in `stackRoot()`, which
walks both: a fence is drawn behind its members, so raising one has to carry
them or it would cover its own contents.

`isContent()` in `board-model.ts` is the second half of `isFurniture()`'s
question, and exists for the same recorded reason: a fence is nobody's furniture
and is not content either, so the count and the ghost latch both ask one
predicate rather than drifting apart.

`canvas/input.ts` is one Pointer Events pipeline for mouse, pen and touch with
exactly one active gesture (`g`); a second finger always wins and converts a drag
into a pinch. **Its header carries the full gesture map. Read it before adding a
binding, and do not split the file.**

The `wheel` handler is the one place that guesses at hardware. A touchpad and a
mouse wheel arrive at the same event and mean opposite things (two fingers is a
*scroll* and should pan in both axes, a notch is the zoom this app has always had),
and no API says which sent it. `readWheel()` is the heuristic, pure and
exported so `tests/input.test.js` can pin the cases: `ctrlKey` is a pinch (every
engine reports one that way, and it is the only pinch notification a page gets),
a non-zero `deltaMode` is a mouse, and otherwise a sideways or fractional or
sub-notch delta is a pad. The answer is **latched for the length of a burst**
(`WHEEL_STREAM_MS`), because a swipe starts slow and reads correctly on its first
event but can look exactly like a wheel once it is moving.

The other thing the handler answers to is the platform's **axis rail**, which
comes in two strengths. A swipe committed to one axis has the other suppressed
outright: straight sideways reports `deltaY` of exactly zero, and nothing can
invent a movement the page was never told about; `Shift` is the way out of that
one (it moves the whole delta onto the horizontal, `dx || dy` so it is right
whether or not the browser already swapped, and it is applied *after* the device
is latched or a mouse would stay latched into panning for the notch after the key
came up). A swipe the platform is only **withholding** is the half `unrail()`
gives back, lifting that axis by up to `UNRAIL_GAIN`.

What it keys off is **how often the minor axis arrives, not how big it is**:
two different questions, and only the first is evidence of a rail. From one pad
within a minute: a railed swipe gave 5257px down and 973px across with the across
in *75 of 349* events; a free one gave 791px down and 1147px across with it in
*58 of 59*. The ratio cannot separate those: a sideways flick with a little
drift looks as lopsided as a vertical swipe with the sideways half confiscated,
and lifting the drift slides the board out from under the gesture. Presence
separates them exactly, because zeroing events is what the rail does. Both
measures start at "delivered whole", so nothing is lifted on the strength of the
first event or two, and `UNRAIL_CAP` bounds the invention on top so a delta the
driver held back and released in one lump cannot be multiplied into a jerk.
Those numbers were got from a per-swipe console log behind a `cmds.debugWheel()`
toggle, which is gone: it had answered its question, and a development aid whose
finding is written down above is a row in the Debug fold that nobody will ever
press again. The measurements stand; the tool that took them does not.

`canvas/renderers.ts` is one entry per item type: `RENDERERS` plus a branch in
`classify()`. Adding a type touches nothing else, and those two stayed in one
file deliberately: they are the pair a new type edits, and splitting them would
double that. What did move out is what was never type dispatch:
`canvas/note-model.ts` (the sticky-note formatting model: pure, and read by the
editor as much as by the renderer) and `canvas/poster.ts` (the video
first-frame grab). Both are re-exported by `renderers.ts`, so no caller had to
learn they moved; `canvas/notes.ts` reads the model directly, because it is the
note *editor* and reaching through the renderer for it was a backwards arrow.

`composeNote()` in that same file is how a new note is written, and it is worth
knowing what it is *not*: there is no second editor. The note is made first and
is an ordinary item from the first keystroke; the card the canvas built for it
is moved out of `#world` into `<dialog id="compose">` for as long as it is being
written, and put back afterwards. `editNote()` takes one option for this:
`surface`, an element that counts as part of the edit, so the bar mounts inside
it and a press on the dialog's own buttons does not commit the note out from
under the press. Three things make it work and each is load-bearing: the card is
`position: static` in the mount, so the board coordinates it carries inline stop
meaning anything while its inline width and height go on meaning exactly what
they mean on the board; the mount reserves `SHEET_ZOOM` times that box and the
card is scaled into it, since a note is 120px and a transform (unlike `zoom`)
leaves `offsetHeight` alone for `noteHeight()` to measure; and the caret is put
on the sheet in an animation frame *after* `showModal()`, because a modal's
focusing steps are flushed at the next rendering opportunity and would otherwise
take it.

Cancelling calls `finish(true)`, which commits nothing, and then takes back the
add. That is why `composeNote()` is handed *how* to make the note rather than a
note: it captures `lastCommand()` either side of the call and hands that token
to `takeBack()`, which undoes it **only if it is still the top of the stack** and
leaves no redo behind: a withdrawal rather than a step through the user's own
history. The first version reasoned instead that the add must still be the
newest thing, because `growNote()` is not undoable, `setNoteContent()` no-ops on
unchanged text and `dismissGhosts()` is hydration. All three are true; none of
them is this file's business, and one of them changing would have silently
undone something else. `takeBack()` asks the question, and `removeItems()` is
the fallback when the answer is no.

### Stickers, and what "stuck" means

Two changes that only look like one: what stuckness *does*, and a second kind of
thing that has it.

**A stuck item pins, ten seconds after you let go of it.** A note lying on a
card used to travel with the card and still be free to be dragged off it; it now
becomes fixed there, and a press on it takes hold of its host instead:
`dragRoot()` walks up the pile, so a sticker on a note on a photograph moves the
photograph. The pile reads as one object under the pointer, which is what the
hover lift has always promised (`travelling()` lifts the whole group), so the
drag was brought into line with the lift rather than given a rule of its own.
**Selection is deliberately not redirected**: clicking a pinned star still
selects the star, so its menu, its colour and Delete all still reach it. What
you have selected and what you are moving coming apart is the one genuinely new
idea here.

**Stuck and pinned are the same relation a few seconds apart**, and only the
second half waits. Sticking is instant and has to be: a photograph dragged
straight after a note was dropped on it must take the note along. Pinning is the
trap if it is: you drop a sticky, see it is two millimetres off, reach for it,
and the photograph moves. So `SETTLE_MS` (10s) buys a window in which the item
is stuck and still free, `isPinned()` is `stuckTo() && !isSettling()`, and
`dragRoot()` stops at the first thing that has not set. The clock starts
wherever `restick()` runs (`commitGeom()`'s committed pair, so an undo that puts
an item back on a card gives it the same window a hand would) and at `addNote()`
and `addSticker()`, since a thing that has just appeared has just been let go.

Runtime only, and absence of a stamp means *set*: a board being opened has been
sitting still however long ago it was written, so `seedSticks()` clears the
clocks with the memo. There is no timer in the rule, either: the drag redirect
and the hover badge both ask at the moment they run, so a comparison against a
stamp is the whole mechanism. The one `setTimeout` is in `canvas/items.ts`, and
it exists only so the badge appears under a hand that is already resting on the
card rather than waiting for the next hover.

"Immovable" has four doors and three answers, which is why `isPinned()` is one
predicate and the responses are not. A pointer drag redirects to the host; the
arrow keys **unstick and nudge**, because the keyboard is the fine-positioning
tool and having ← move a photograph would be an enormous effect from a very
small key; align, distribute, rearrange and the snap sweep **skip** pinned
items, since a rider's place is a fraction of its host and the host is what the
sweep moved.

**Unstick asks a wider question than the rest**: `isRider()`, not `isPinned()`.
Unsticking something inside its settle window is exactly what you want to be
able to do: it is how you say "leave this here but do not fix it", without
waiting for it to fix itself so that you can unfix it.

**`meta.loose` is the app's first durable piece of stickiness**, and it is the
exception that keeps `sticky.ts`'s rule honest. The positive relation stays
measured (a file that also recorded it could disagree with its own geometry),
but "I unstuck this on purpose" cannot be re-derived, because the usual reason
to unstick a note is to nudge it and the note is therefore still lying on the
card it came off. One guard at the top of `stuckTo()` implements the whole of
it: a loose item behaves exactly as one lying over nothing, so riders, travel,
Mobile placement, stack order and the `meta.stuckTo` stamp all follow with no new
code path. `wouldStick()` is deliberately *not* guarded: a drag that finds a
host is the way back, and `resettle()` clears the flag on any pointer drop that
lands on a card. The flag rides the geometry snapshot pair (`snapshotGeom`), so
one undo restores the decision along with the position; `resettle()` runs in
front of the commit rather than inside it, since replaying it would mean undo
could never restore "loose" at all.

**A sticker is a board item of `type: 'sticker'`**, not a decoration in the
host's `meta`, and that is the load-bearing choice. As an item it gets undo,
selection, z-order, the trash, `.mbrd` serialization, the hover lift, culling,
and every line of the stick machinery above. As a field it would need a parallel
implementation of all of them. The cost is one more branch wherever a type is
switched on, which in this codebase is a short list by design: `RENDERERS`, a
`defaultSize`, and what the feed, the trash and the snapshot should say.

- **`isSticky()`** is the predicate that says which kinds stick, read by
  `sticky.ts`, `stacking.ts` and the serializer. Completeness is the point of
  exporting it: a kind that sticks in `stuckTo()` and is not recognised by
  `stuckFollowers()` is a thing that gets left behind when its host moves.
- **`cannotHost()` gets a sticker exemption**, not a general loosening. A sticker
  may land on a fence and on the title card, both of which a note may not, and
  both refusals had the same reason: a note riding a Mobile band or landing in
  the packed first row as an obstacle nothing packed around. For decoration that
  is the desired behaviour, not the bug it was for a note. Hint cards are still
  refused: a hint is deleted the moment real content arrives.
- **Deleting the host takes its stickers and leaves its notes**, in one undo
  entry (`stickerCascade()`). Two rules because the things are two: a star on a
  photograph is a remark about it and means nothing once it is gone, while a note
  is something you wrote. The walk collects stickers alone, which is also what
  cuts it short at the first surviving host.
- **A loose sticker is a fence member and a pinned one is a rider**, which needs
  no new code; it falls out of `isRider()`. `isJoinEnd()` in `board-model.ts` is
  what keeps a sticker out of the web, and it is deliberately not `isContent()`:
  the same predicate serving connection eligibility *and* fence membership would
  have taken loose stickers out of fences to keep them out of the web.
- **The artwork is Phosphor, and `web/assets/stickers.svg` is generated.**
  `tools/gen-stickers.mjs` vendors forty-five glyphs at a pinned revision, the
  same bargain `tools/gen-formats.mjs` makes with file-analyser, and the same
  do-not-hand-edit rule. It is a second sprite, kept out of `icons.svg` so
  `tests/icons.test.js` can stay strict in both directions: these are content
  picked at runtime, so nothing static can reference them.

  Two weights, by one rule. **Duotone** for anything with a body: it is two
  paths, a background silhouette and the outline over it, which is exactly the
  paper-and-ink construction a sticker wanted, already drawn. **Bold** for the
  marks that *are* a line (the cross, the plus, the arrows), because Phosphor
  gives a line glyph a generic rounded-square plate as its duotone background,
  and a plus sticker that came out as a paper card with a plus on it is a
  different object.

  Nothing is stroked. Phosphor draws every weight as a *filled* path, outline
  weights included, so there is no line-weight token and `cards.css` writes
  `stroke: none` out. The paint arrives by inheritance (`fill` is the paper,
  `color` is the tint), and a path opts out with `fill="currentColor"`, which is
  the only value that still follows the tint. Inherited properties are the only
  reason a stylesheet can reach past an external `<use>` at all, which is the
  same fact the icon sprite turns on. The generator is what inverts Phosphor's
  own convention (`fill="currentColor"` on the root, `opacity="0.2"` on the
  background) into this one.
- **`stickers/catalogue.ts`** is a hand-written table and stays one, which is
  the line between the drawings and the decisions: which glyph a shape is drawn
  as is upstream's business, while which forty-five are worth having, what each
  is called, where it is filed and what colour it is *born* is not. The ids are
  mbrd's rather than Phosphor's, because an id is written into a `.mbrd` as
  `meta.shape` and cannot move when an upstream icon is renamed. It imports
  nothing at all, which makes it the lowest module in the graph.
- **`ui/sticker-window.ts`** is the pad: a panel on the same right-hand edge as
  the Playlist's player, and one of the three that `ui/panel-stack.ts` keeps to
  one at a time: opening the player puts the pad away and remembers it, and
  closing the player brings it back. The stack is a module variable, so a
  reload starts with everything shut. Drag a tile
  onto the board, or tap a tile and then tap the board. Under a finger a tile's
  star answers only once the tile is tapped. Favourites are app-wide and
  live in `localStorage`, not in the `.mbrd`: a board you send somebody carries
  your stickers and not your picks.
- **Mobile is the one genuinely new mechanism.** The feed is a DOM masonry rather
  than the world drawn small, so there is no transform between a tap and a world
  point: `feedPointToWorld()` goes through the *item* instead: which tile, where
  in the tile, then the same fraction of that item's own box. Pinned stickers are
  drawn on their host's tile at the fraction they hold on the canvas; a loose one
  has no tile to be drawn on and is not drawn, which is the one place this view is
  knowingly not the board.

### Ghosts, exits, grain, models

Ghost cards (the hints a blank board opens with, three sentences and the whimsy
dial) are **real items** in `board.items`, not an overlay, because an overlay
would have meant a second gesture pipeline beside `canvas/input.ts` for the sake
of four cards. `onboarding.ts` owns their ids (`GHOST_IDS`) and their geometry
(it is under `state.ts` rather than in it, because every function in it is
hydration and none of it goes through the door), and `canvas/ghosts.ts` owns the
words and the moment they go, since neither of those two sits anywhere near
user-facing prose. An item carries only a key in `meta.hint`. Being furniture
rather than content is enforced at exactly three
places: `serializeBoard()` strips them so no `.mbrd` carries one, `removeItems()`
does not bin them, and `dismissGhosts()` is hydration rather than a command (no
commit, no history), which is what makes their leaving survive an undo of the
import that triggered it.

`canvas/exit-anim.ts` is the animation a card plays as it is deleted, and the
whole trick is that it runs on a **clone** lifted into a screen-space overlay
while the real node is discarded on schedule. Nothing there touches state, undo,
media release or culling; the clone is stripped of its `<video>`/`<audio>` source
so a card fading out cannot hold a stream open, and undo can rebuild the item
immediately without two nodes fighting for the same id. `exitKindFor()` is pure:
the whimsy tier picks the feel, except a title card, which vanishes and drops a
chip toward the drawer button.

`canvas/grain.ts` takes both its position **and** its size from the board: the
paper travels on a pan and scales on a zoom, because flecks that belong to the
sheet are a fixed size *on the sheet*. Locked to the glass it reads as dirt on
the lens; travelling but not scaling reads as a second surface with its own idea
of how big things are. It is a canvas wider than the window that the compositor
carries on a pan and a zoom, redrawn only when an edge of it would show; the
Mobile sheet's is still a CSS background. A scaling grain sweeps its frequency
through the grid's. The noise is isotropic rather than a lattice, which is what
turns what would be hard moiré into a broad swim, and it fades out between 40%
and 30% zoom. Harsh has none.

`canvas/model.ts` holds **one** WebGL context for the whole app and blits it into
each card's 2D canvas; browsers cap contexts around sixteen and a panning board
would spend them all. Model cards are stored as self-photographed WebP stills
until "Rotate model" hands the geometry back.

---

## Size and arrangement

`measure.ts` sits beside `util`/`geometry` at the bottom: pure, no DOM, no
`state` import. It defines the board's one link to reality: `settings.scale` is
**world units per millimetre**, and `settings.units` only chooses the names the
numbers are dressed in. Geometry never reads either. `canvas/paper.ts` draws a
real A4/A3/Letter outline through that scale, and dragging its corners sets the
scale; that is the intended way to set it, not typing a number.

`arrange/arrangements.ts` is likewise pure: every arrangement is
`(items, opts) => [{x, y}]` in input order, so a fresh import and "Rearrange all"
share one code path. `spacing` always means edge-to-edge gap; passing a `seed` is
what makes a layout move its slots, so seedless calls stay reproducible.

---

## Assets and persistence

Items never hold a Blob or URL, only `asset: { hash, embedded: true }`.
`storage/assets.ts` is the hash → bytes registry, which is what makes
dedupe-by-content free. `storage/zip.ts` is a hand-rolled ZIP over the browser's
own `CompressionStream('deflate-raw')`; `storage/mbrd.ts` is the `.mbrd`
container on top of it (`research/docs/mbrd-format.md` is the spec).

`storage/storage.ts` keeps **Save and Export deliberately separate**: Save writes
to IndexedDB (same store as the autosave interval), Export packs the `.mbrd` file
via the File System Access API where available. They fail differently, and the UI
says which is which.

Those are two of three failure models that once shared one 949-line file, so it
is now three: `storage/storage.ts` is the **file** half (the picker, Save,
Export, Open, New), `storage/session.ts` is the browser's own copy (the
IndexedDB working cache, the background autosave, the restore at boot), and
`storage/naming.ts` is the pure title ↔ filename pair both need. The split had
to answer *who owns the file handle*, and the answer is `storage.ts`: a handle
is about the document somebody chose on disk, a session is about the copy this
browser keeps. So `session.ts` is handed the handle, the created-stamp, Export
and the discard prompt through `initSession()` and never imports back;
`storage.ts` re-exports what moved, so no caller had to learn about it.

Any path that can replace the current board must go through the discard
confirmation, which is `ask()` in `ui/dialog.ts`. It replaces `confirm()`
because a destructive question has *three* answers, and the useful one is "no,
let me save this first". It resolves to `'go'`, `'keep'` or `'cancel'`, and every
accidental way out (Escape, backdrop, close) is `'cancel'`; with no document it
resolves to `'cancel'` too, so an unanswerable question about discarding
somebody's work is answered "don't". Passing a `field` changes the contract to
"what" rather than "which", and it resolves to the trimmed string or `null`.

**Two boards on screen are nobody's**, and every writer asks before it writes:
the not-found board (a missing address) and the benchmark's standard board
(`#bench`, generated by `perf/bench-board.ts`). `notUsersBoard()` in
`onboarding.ts` is the question; the file writer, the compaction, the autosave's
snapshot, the shelf and every door that replaces a board (`shelveCurrent()`)
ask it, and `tests/bench-guard.test.js` holds them against a folder that
already has the user's board in it. **A new place that writes where the user's
board lives asks it too** - forgetting is silent, and costs somebody their board
the first time they run the benchmark. The engine that board exists for is
`perf/bench.ts`: preset moves driven from inside the page, recorded frame by
frame and written out as JSON, with Android's FrameMetrics beside the page's own
rAF (`MbrdBench.java`). `research/bench-2026-09-23.md` is the reasoning.

`storage/idb.ts` is the whole IndexedDB surface (four stores: `kv` for the board
snapshot, `assets` for Blobs by hash, `library` for the packed boards on the
shelf, and `matte` for the cut-out cache), and it is **crash recovery only**. The
durable artefact is always the `.mbrd` the user saved.

*Transfer all to app* takes everything out of a browser at once
(`storage/transfer.ts`: the shelf, the cut-outs and the settings, one file), and
`bringTransfer()` in `storage/storage.ts` is what an app does with it: `openFile()`
asks first whether a file is one, files every board in it as a new one, and
writes over nothing. The website's move to mbrd.app hands the same files from a
page at the old address to one at the new (`ui/moving.ts`, switched by `MOVING`
in `storage/cloud/config.ts`).

One thing in it is not recovery and is in no board's file: `storage/cutouts.ts`, the box
of one's own cut-outs, which every board on this device shares. It is in `kv`
because `assets` is swept on each autosave down to what the board on screen
names. A wallpaper made from the box (`ui/cutout-box.ts`) copies its pictures
into the board, so a `.mbrd` still holds all it shows; and a board that comes
with cut-outs of its own puts them in the box when that is opened
(`adoptCutouts()`), except those that were deleted from it.

`storage/matte-cache.ts` is the one derived thing in the app that outlives the
session, and the reason is cost rather than importance. `canvas/display.ts` makes
a display copy of every picture and holds it for the session; that is right for a
copy costing a decode and an encode and wrong for one that ran a neural network,
so a *matted* copy (and only a matted one) is written here and read back on the
next load. Everything in it is derived and droppable: the key carries every input
that moves a pixel (the crop, the turn, the sharpness ceiling, the encoder
quality, the model and runtime pins, a hand-bumped revision), nothing in it ever
throws, and a miss only costs the picture being derived the way it always was.
`clearSession()` empties it beside the other three: a cut-out is the photograph
with its background taken off, so leaving one behind after **Clear everything**
would be leaving the photograph.

The desktop app cuts out with a finer model than the bundled u2netp, once it has
it. `desktop/native/matte.ts` downloads it on the first cut-out into
`models/` in the data folder, held to a pinned SHA-256, and runs it in a child
process: opening it blocks for seconds, and a graphics driver that falls over
must not take the app down. Which model a machine gets is
`desktop/native/matte-models.ts`. A failure on the card moves that copy to the
processor's model until the next version, and everything else falls back to
u2netp. The cache key above names the model, so small-model copies are redone.

The cut-out editor (`ui/cut-editor.ts`) has a second model, SlimSAM, for picking
a whole thing with a scribble. `canvas/objects.ts` starts a matte worker of its
own for it: the photo is read once, which takes seconds, and each scribble is
then answered in a fraction of one. The model's outline is 256 cells wide, so
only the parts the scribble touched are kept and the edge is moved to the
photo's own by a guided filter (`snapTo()` in `canvas/outline.ts`). A cut-out
made with u2netp gets the same edge. The worker ends with the editor.

`optimize/` is loaded by dynamic `import()` and never runs on its own; it is a
button. Nothing in it fires on import, on save or on a timer; it says what it is
about to do first, and originals stay under `meta.was` so the undo is real. It
touches only what it can make meaningfully smaller (`WORTH_IT` in `optimize.ts`),
which is why it is allowed to be lossy at all. The browser does the work:
pictures through `picture.ts`, sound through `opus.ts`. Video is deliberately
left alone (a wasm encoder pins a core for the length of the clip), so
`optimize/media.ts` is down to one job, pulling a first frame out of a clip no
browser here can decode (H.265 from a phone), and that is the one path that needs
ffmpeg.

`import/budget.ts` is the importer's memory boundary and the only one: the
500-file cap in `import/drop.ts` is a UX guard, not a limit on bytes, since one
50 KB PNG can claim 30000×30000 and cost gigabytes at `createImageBitmap()`. New
import paths take `IMPORT_LIMITS` and a byte budget, not a file count.

---

## Three shells, one bridge

The same `web/` tree runs in three places, and nothing below `main.ts` knows
which.

- **The browser** is the default. Boards live in IndexedDB (`storage/idb.ts`),
  the service worker keeps the app offline, and every port in
  `platform/platform.ts` has the answer the website gives.
- **The desktop** (`desktop/`, Electron) serves `web/` from its own `app://`
  scheme with `web/_headers`' policy on every answer, keeps the store as a
  folder of files, and runs a real ffmpeg. No board lives inside the app:
  every board is a `.mbrd` file, and the ones the app makes are in the boards
  folder, `Documents/mbrd` or the one picked in Settings (`desktop/boards.ts`,
  which lists the folders used before too). The first thing put on a new board
  makes the file: an empty board, or the example with nothing added, is never
  stored, on the web either (`nothingToKeep()` in `storage/storage.ts`). Then
  the autosave writes the edits to it (`writeToFile()` in `storage/session.ts`),
  adding only what changed, a rename renames it, and the first start moves
  the shelf's packed boards into it (`adoptFolder()` in `storage/storage.ts`).
  The file is the only copy: the store keeps which file is open and where the
  view was, and a start reopens the file (`readZipBlob()` in `storage/zip.ts`).
- **Android** (`mobile/`, Capacitor) serves a staged copy of `web/` from
  `https://app/` with the same policy, and keeps the boards the same way in
  `Documents/mbrd/` (`MbrdBoards.java`), with no permission on Android 11 and
  later.
  `mobile/README.md` is its map.

Both shells put **one object** in the page before any script runs:
`window.mbrdDesktop`, in the shape `Bridge` in `platform/electron.ts` names.
The desktop's comes from `desktop/preload.ts`, and the phone's from
`mobile/bridge/mbrd-bridge.ts`, which `MbrdShell.java` injects at document
start. `main.ts` is the only reader. It hands the object to
`electronPlatform()` and `electronStore()` and calls `setPlatform()` once,
before anything touches the store. So the phone needed no branch of its own.
`shell: 'capacitor'` and `platform: 'android'` are the two keys a branch that
must not run on a phone can test, and `tests/mobile-bridge.test.js` holds the
two bridges to one shape.

`isDesktop()` answers *was a shell wired*, not *is this a computer*. It is true
on the phone too, which is what gives the phone the desktop's Save and the
panel's "Check for updates".

Every check lives on the far side of the bridge (`desktop/files.ts`,
`MbrdFiles.java`), never in the page: a crafted file that finds an XSS can call
the bridge directly, so the page is never trusted to name a path.

### What only the desktop does

- **Windows.** Each window is a `Shell` in `desktop/main.ts`, with its own board,
  bar and unsaved state, and `shells[0]` is the one used last. A board is open in
  one window at most: opening it again brings its window forward, and renaming,
  moving, binning or saving over it from another window is refused. The windows
  share one store, so a list kept there is changed under `acrossTabs()`
  (`util.ts`), as two browser tabs do it, and a page asks `windows.mine()` which
  board is its own before it reads the session.
- **Stay on top, see-through, click through** (`desktop/float.ts`). None is kept
  for the next start. A window that lets clicks through cannot be clicked to
  bring it back, so it is only let through once a system-wide shortcut to undo it
  is registered.
- **Cards and other programs** (`desktop/outside.ts`). A card dragged out, or
  opened elsewhere, is a copy in `outside/` in the data folder, kept for a week.
  The folder of an opened one is watched, and a save there replaces the card's
  file (`ui/outside.ts`). A save made while mbrd is closed is not brought in.
- **Watched folders** (`desktop/watched.ts`) are kept in `watched-folders.json` in
  the data folder, by board and fence. They are not in the `.mbrd` file, because a
  path means nothing on another computer.
- **Recent boards** on the taskbar icon or the Dock (`desktop/recent.ts`), for an
  installed copy only.

### AI apps (the MCP server)

The desktop app lets an AI app such as Claude work on the open board, over the
Model Context Protocol. It is off until "Let AI apps work on boards" is turned
on, and nothing listens before that. The path of one call:

1. The AI app runs `desktop/mcp-server.ts` (`dist/mcp.js`, under mbrd's own exe
   as plain Node) and speaks the protocol on its stdin and stdout
   (`mcp-protocol.mts`, both the 2026-07-28 revision and the `initialize` ones
   before it).
2. That reads `mcp.json` in the data folder and connects to the running mbrd's
   pipe, or starts mbrd if it is closed. The pipe's name and token are new at
   every start.
3. `desktop/mcp-link.ts` holds the arguments to the tool's schema and every path
   to `mcp-paths.mts`, reads the files, and sends the call to the page.
4. `ui/mcp.ts` runs it through the same functions a person's click runs, one
   call at a time, so everything shows on screen. One call that edits cards is
   one undo step (`asOneStep()` in `history.ts`).

`platform/mcp-tools.ts` is the list of tools, and it imports nothing because all
three sides read it. **An AI app may do what the app can, and what cannot be
undone waits for a person's yes**: `approve()` in `ui/mcp.ts` asks before the bin
or the history is emptied, a board deleted, a file written over, a person's own
step undone or a board sent to Drive. Optimize and the two Drive removals show
the app's own question instead. No answer in five minutes is a no.

Left out on purpose: Clear everything, signing in and out of Drive, updates, and
the switch itself. A picture at a web address is not fetched.

**On the website the same tools go to an AI built into the browser** (WebMCP,
`platform/webmcp.ts`), registered as the page loads and with no switch, by the
maintainer's decision of 2026-12-28: the browser is what lets its AI in. The
calls run through `ui/mcp.ts` too, so the same ones wait for a yes. A page cannot
read a file by its path, so the arguments that name one are taken off, and `look`
is left out, because WebMCP cannot hand over a picture yet. The shells never
register them.

`web/.well-known/` tells agents what is here: `ai-catalog.json`, linked from the
home page's `Link` header, and one skill, `agent-skills/mbrd/SKILL.md`. An edit to
the skill needs its new sha256 in `agent-skills/index.json`
(`tests/agent-files.test.js`). There is no API catalog, MCP server card or DNS-AID
record, because mbrd has no online API or agent for them to name.

### `desktop/package.json`

JSON has no comments, and these notes lived in its `description` until the
installer wrote that description into every shortcut. The quotes in it broke
the shortcut's line, and the icon field held a slice of the prose, so Windows
drew no icon (research/old/done-2026-09-15.md, R4). The description is now
the app's name, and `tests/desktop-icon.test.js` keeps it short and plain.

- **A second package** rather than dependencies on the root one, which
  declares none and must keep declaring none: `npm test` at the root installs
  nothing, and CI's first leg checks that claim. sharp and onnxruntime-node
  are runtime dependencies of this app and could not live there.
- **No `"type": "module"`.** Both bundles are CommonJS, because a preload
  script under `sandbox: true` must be, and one format for the package is
  cheaper than two rules.
- **Version 0.0.0 on purpose.** The release workflow and
  `scripts/portable.mjs` read VERSION out of `web/assets/js/version.js`
  (`scripts/version.mjs`) and hand it to electron-builder as
  `-c.extraMetadata.version`. So there is one stamp rather than three, and an
  unpackaged run has no version at all, which is why the updater runs only
  when `app.isPackaged`.
- **Every runtime dependency is external** to the build, not bundled: sharp
  and onnxruntime-node carry `.node` binaries esbuild cannot inline. They are
  `dependencies` for that reason. electron-builder ships those and prunes the
  rest.
- **`productName` is here as well as in `electron-builder.yml`**, because
  different things read the two. electron-builder's names the executable and
  the installer. This one is what `app.getName()` answers, which is what
  `app.getPath('userData')` is built from. Without it the name falls through
  to `name`, and a person's boards would live in `%APPDATA%/mbrd-desktop`.
  Changing it after a release strands every board written under the old path.

---

## What reaches outside

Everything else in mbrd renders the same with the network off. These are the
exceptions, the whole list, and `web/privacy.html` says each of them to the
person using the app. A new one is a sentence there in the same commit:

- `canvas/embed.ts` turns a link card into a YouTube or Spotify player **per
  click, never by default**, because loading an embed tells someone else's
  server what is on this board.
- `canvas/embed-meta.ts` rides on that same click: when a player is pressed (a
  canvas card, a Feed tile, the viewer) and its card has no stored title, it
  asks the service's oEmbed endpoint for one, and Spotify's CDN for the cover.
  The player is contacting the service at that moment anyway, so the fetch
  tells it nothing new, and drawing a card fetches nothing.
- `optimize/media.ts` fetches the ffmpeg core from jsdelivr on first use, since
  thirty megabytes is not something to ship in the shell. Nothing about a board
  is sent, only the request for the core, and it is the one thing in
  `optimize/` deliberately absent from `SHELL` in `web/sw.js`, so video posters
  are the single feature that degrades offline until the core has been fetched
  once. Everything there fails to "no poster", never to a broken card.
- `desktop/native/matte.ts` downloads a cut-out model from Hugging Face
  (`matte-models.ts`, about 220 MB) at the first cut-out in the desktop app,
  and keeps it. No picture is sent.
- `storage/cloud/` talks to Google Drive, once the person connects it or opens
  a share link: Share link uploads a board, and Save to cloud, or Keep all
  boards in Drive, keeps one there, uploads it after each autosave and looks for a
  newer copy when it is opened or come back to. With all kept, the boards that are
  not open are uploaded too, in the background. Sign-in is a navigation to Google's page.
- The update checks: `ui/web-update.ts` asks the site's own host for a new
  service worker every fifteen minutes and on a return to the tab;
  `desktop/updates.ts` and `MbrdUpdate.java` ask GitHub's API for the latest
  release at most about once an hour, the desktop while it is open and Android on a
  return to the app. The desktop downloads from GitHub on Update, on
  Windows only the app's own files when the rest has not changed
  (`desktop/update.nsi`);
  Android downloads what that check finds at once, unless Data Saver is on.
  Its switch is the panel's "Check for updates automatically", on by default,
  kept per device by `platform.ts` and handed to the shell (`updates.auto`)
  at every start, since each shell's first look comes before the page is up.
- An AI app the person let in (below) reads boards over a pipe on this computer
  and may send them to its maker. mbrd itself contacts nobody for it.

`ui/fonts.ts` is the counter-example: a dropped `.woff2` goes into the `.mbrd`
as an asset rather than a face being fetched, so a board keeps its look when it
is sent to someone else.

Adding another needs an argument in the pull request.

---

## Look

**What the app looks like, and the rules a new part has to keep, are in
[`look.md`](look.md).** This section is the machinery under it.

Every colour, radius and spacing value is a CSS custom property in `tokens.css`;
`ui/appearance.ts` writes them onto `:root`. That module is the look *model*
(what a look is, how it is applied, stored and derived from pictures), and
`ui/appearance-controls.ts` is the panel that drives it. They are a seam rather
than a cut: the controls reached upward for thirteen names and the model back
down for eleven, so the panel is handed what it borrows through
`initAppearanceControls()`, with `current` passed as a **getter** because the
model reassigns it whenever a board arrives. `settings.appearance.vars` is the
only part of a board that reaches the browser as *code*, so it is filtered
through the `TOKENS` allowlist in `ui/look.ts`. Keep it that way.
`ui/pigments.ts` derives whole palettes in OKLCh from board pictures (48×48
canvas, nothing uploaded) and repairs contrast afterwards.
`ui/picture-palette.ts` decides which pictures feed it and when to run it again,
and borrows the look through `initPicturePalette()` in the same way, so it
loads in Node where the model cannot.

The palette menu is the one control for "what colour is this board?": five named
palettes and **Dynamic**, which is the board's own pictures. There is no separate
switch: choosing Dynamic allows the extraction and runs it, and choosing a name
takes the permission away and drops every pigment the look was carrying. What the
menu *shows* is derived rather than stored (`dynamicOn()`: permission plus
pigments actually inline), because neither `auto` (permission) nor `derived`
(provenance, and absent from older looks) answers "is this board wearing its
pictures' colours right now". A new board is Dynamic too, and says so, while it
waits in Neutral (`DEFAULT_PALETTE`) for enough pictures; choosing Dynamic puts
Neutral under it for the same wait. The board takes its colours on its own at
`AUTO_PALETTE_FLOOR` pictures (three, in `layout-settings.ts` with the pure gate
`autoPaletteReady()`), and that floor is on the automatic path only; asking for
it by name has none.

**The dark theme is a flag on the look (`dark`), and its colours are never
stored.** `ui/scheme.ts` puts `data-scheme` on `:root`; the named palettes have
dark twins in `tokens.css`, and pigments taken from pictures or picked by hand
get theirs from `darkSheet()` in `ui/pigments.ts` as they are shown. The file
keeps the light ones. `localStorage` keeps both, because `index.html` has to
paint the right one before any module runs.

A palette change fades over `--dur-palette`: the colour tokens are registered
with `@property`, so `:root` transitions them and everything that reads one
follows. The board's canvases cannot, and `followFade()` repaints them
meanwhile. Light to dark is a view transition where the browser has them.

### The stylesheets

CSS is a set of files loaded in order from `index.html`, each covering one
subsystem, and **the order is the cascade**: later files win at equal
specificity:

| file | covers |
| --- | --- |
| `fonts.css` | the bundled `@font-face` set |
| `tokens.css` | every custom property |
| `base.css` | reset, type, the page, paper, grain, the surround, the boot cover |
| `wallpaper.css` | the cut-out photographs at the window's edges, their chooser and their editor |
| `canvas.css` | `#viewport`, `#world`, the transform layer, the grid, the connections, item shadows, the paper outline, the Mobile sheet and masthead in screen space |
| `items.css` | the item box itself, and the plate a filed card is printed on |
| `ghosts.css` | the hints a brand-new board opens with |
| `fences.css` | a region drawn on the board rather than a card lying on it |
| `media.css` | cover art, and the two players that run on a card |
| `cards.css` | the cards whose face the app draws: notes, links, stickers, models, embeds |
| `item-chrome.css` | what is drawn over a card rather than in it: grips, marks, the aim ring |
| `sidebar.css` | the panel, and the parts every other panel is made of: the row, the tick, the switch, the slider, the title and the close |
| `chrome.css` | the corner, HUD readouts, the toolbar, the now-playing bar |
| `drawer.css` | the corner dock and the drawer window (`ui/drawer.ts`), and the fly-out a deleted card plays (`canvas/exit-anim.ts`) |
| `menu.css` | the panels that open over the board to be answered: Find, the context menu and the toolbar flyouts, the fence offer, the connection chip |
| `library.css` | the board switcher (`ui/library.ts`) |
| `status.css` | what the app says while it works (the drop target, the waiting strip, the toast slips), plus the global `prefers-reduced-motion` stop, which is here because its one exception is the indeterminate bar |
| `dialog.css` | the sheets: the questions, the note composer, Credits, Shortcuts, Board contents, Export as, Link properties, the Collage and the cut-outs |
| `viewer.css` | the viewer (`ui/viewer.ts`) and documents read inside it (`ui/documents.ts`) |
| `editor.css` | the text editor inside the viewer (`ui/editor/`): its bar, its find, its page |
| `color-picker.css` | the saturation square and the hue (`ui/color-picker.ts`) |
| `sticker-pad.css` | the drawer of shapes (`ui/sticker-window.ts`) |
| `mobile.css` | touch, small screens, and the mobile-only rules |
| `timeline.css` | the Timeline in both its faces: the foot strip and the sheet |
| `clean.css` | the hidden cleaning game |
| `landscape.css` | a phone held sideways |
| `quality.css` | the `[data-whimsy]` and `[data-quality]` tails. **Must stay last**, because both have the same specificity as what they override and win on document order alone |

Twenty-seven, and that is the whole of `index.html`'s list. One more sheet
exists and is not in it, which is why it is not in the table: `patch.css`,
which dresses the two documents, `web/patch.html` and `web/privacy.html`, in the
sidebar's parts. The app shows either over the board, in a frame
(`ui/site-page.ts`), so the board is still up on the way back. `SHELL` in `web/sw.js` caches all twenty-eight, since an installed
app is offline on every page it has.

This was one 6,000-line `app.css` until it became the file every interface
change had to touch at once. The eight from `drawer.css` to `sticker-pad.css`
were then one 2,370-line `overlays.css` until *that* file had eleven unrelated
subsystems in it and had become the thing the first split was for; `items.css`
went the same way afterwards, into the six from `items.css` to `item-chrome.css`
above. The order above is `index.html`'s, and **the order is the cascade**: it
is not cosmetic, and `quality.css` being last is load-bearing rather than tidy.
A table that lists fewer sheets than the page loads is worse than no table: a
new sheet placed by it lands in the wrong half of the cascade.

### The stack

Every `z-index` in the app, in one place, because the order was reconstructible
only by opening fourteen files and each of them could only ever explain its own
number.

The root's numbers are a ladder of tokens, `--z-chrome` (20) to `--z-splash`
(90), at the top of `base.css` and not in `tokens.css`, so that a board file
cannot restack the app. Beside them are a `100000 !important` and a `1000000`,
which look like outliers on one axis and are not. **There are four
stacking contexts, and a number only ever means something against its siblings
inside one of them.** Two of the three seams are made by properties nobody wrote
for the purpose: `#viewport` carries `contain: layout paint`, and `#world`
carries a permanent `transform`. Both of those create a stacking context as a
side effect, which is what seals the board's own numbers away from the chrome's,
and is the whole explanation of the `100000`, which cannot reach the toolbar at
`20` however large it is. The third seam is `paintStack()`'s own inline number,
which makes every mounted card a context as well. Above all four is the **top
layer**, which is not a z-index at all.

**The root context**: the children of `<body>`. This is the only table where a
number is a claim about the whole screen.

| z | what | declared in |
| --- | --- | --- |
| *top layer* | `#ask`, `#pick`, `#compose`, `#viewer`, `#credits`: a `<dialog>` opened with `showModal()` is promoted out of the page entirely | `dialog.css`, `color-picker.css`, `viewer.css`. **None of them declares a `z-index`, and none can**: the top layer is above every number here by definition |
| 99999 | the view-change debug strip | `perf/view-perf.ts`, as an inline style; the one thing in the app that outranks the app |
| 90 | `#splash`, the boot cover; `#nojs`, its no-JavaScript twin | `base.css`; the `<noscript>` `<style>` in `index.html` |
| 70 | `#search`, over the context menu, which it can be opened from | `menu.css` |
| 61 | `#fence-prompt`, the offer under a rubber band | `menu.css` |
| 60 | `#ctx-menu`; `#drawer-ghost`; `.sticker-ghost` | `menu.css`; `drawer.css`; `sticker-pad.css` |
| 59 | `#conn-chip`, deliberately *under* the menu, because the menu is opened from the chip and then covers it | `menu.css` |
| 50 | `#toast` | `status.css` |
| 42 to 46 | the cleaning game's bars, tools and intro; 42 is also `#pick-done`, the way out of selecting | `clean.css`; `chrome.css` |
| 41 | `#mobile-header-edit-btn`, but only while `#sidebar.is-open` | `sidebar.css` |
| 40 | `#sidebar`, `#header-panel`; `#library`; `.player-window`; `.sticker-window` | `sidebar.css`; `library.css`; `mobile.css`; `sticker-pad.css` |
| 39 | `#drawer-window`, a rung *under* the panels, because the sidebar opens over the same corner and at a tie the drawer would win on document order alone (it is appended to `<body>`, the panels are written in `index.html`) | `drawer.css` |
| 30 | `#menu-btn`, `#mobile-header-edit-btn`, `#mobile-find-btn` | `sidebar.css` |
| 25 | `#drop-overlay` | `status.css` |
| 24 | `#exit-layer`, the delete fly-out | `drawer.css` |
| 22 | `#busy`, the waiting strip, under anything opened since | `status.css` |
| 21 | `#tour`, `#tour-editor`; `#wallpaper-picker` | `chrome.css`; `wallpaper.css` |
| 20 | `#corner`, `#toolbar`, `#pen-bar`, `#board-path`, `#nowplaying`; `#drawer-dock`; `#timeline-strip` | `chrome.css`; `drawer.css`; `timeline.css` |
| 18, 19 | `#wallpaper` and its editor, only while a wallpaper is edited | `wallpaper.css` |
| 2 | `#mobile-feed`, `#mobile-playlist` | `mobile.css` |
| *auto* | `#viewport`, then `#grain`, `#wallpaper`, the axes (`#axis-ink`) and the grid's dots (`#grid-ink`), or `#grid-hold` for both while the view moves, then the paper on `<body>`: document order, no number | `canvas.css`, `base.css`, `wallpaper.css` |

Three of those are worth reading as decisions rather than as numbers. **59, 60,
61 are one conversation**: the connection chip is below the context menu because
the menu can be opened *from* the chip, and the fence offer is above it because
the two can never be up together and a right-click withdraws the offer. **41 over
40** is the masthead pen keeping the top-left corner the sidebar slides over,
which is right on a desktop and wrong on a phone, where `mobile.css` takes the
pen away instead. And **the two feed surfaces at 2 are siblings of `#viewport`,
never children of it**. `index.html` says why, and it is not about layering: a
surface nested inside `#viewport` would inherit `--iz` and be caught by the
whole-board style invalidation `canvas/mobile-frame.ts` exists to avoid.

**Inside `#viewport`**, sealed by `contain: layout paint`. Every number here is
under all of the chrome, because `#viewport` itself is `auto` in the table above.

| z | what | declared in |
| --- | --- | --- |
| 21 | `.note-toolbar.is-mobile`, the formatting bar across the top of a phone | `cards.css` |
| 6 | `.note-toolbar`, the desktop float: screen space, so it is never scaled by zoom nor clipped by the item box | `cards.css` |
| 5 | `#marquee`; `#fence-ghost`: the same number for the same reason, both being board furniture the toolbar and the panels have to stay over | `canvas.css`; `menu.css` |
| *auto* | `#world`, and before it `#web-plane`: the fences' faces and, over them, the connection lines. A sibling that takes `#world`'s transform and not a child, because inside it the lines merged the cards they cross into one layer | `canvas.css` |

The `21` is the one that looks like it is reaching for the chrome and is not: it
cannot outrank `#toolbar` at 20 from in here, which is why the phone's note edit
mode *hides* the two corner buttons through `:root.note-edit-mobile` rather than
trying to cover them. When the same bar is mounted in the note composer instead,
it is inside a `<dialog>` and so in the top layer, and none of this applies.

**Inside `#world`**, sealed by the permanent `transform` that makes pan and zoom
one composited layer.

| z | what | declared in |
| --- | --- | --- |
| 1000000 | `#item-rings`, a selected card's outline and corner marks, as a twin above every card, so that nothing lying on a card covers them | `canvas.css` |
| 100000 `!important` | `.item[data-type="title"]` while hovered or selected, above the detail rung (not under `.zoom-far`) | `canvas.css` |
| *per item, inline* | the visual stack: `paintStack()` in `canvas/items.ts` writes each `.item` its rank, with every fence in a band below every card | `canvas/items.ts` |
| −1 | `#item-shadows`, the shared underlay every card's shadow is painted into | `canvas.css` |

**The `100000` is correct and should stay.** It is not competing with the
chrome (it cannot, from inside two nested stacking contexts); it is competing
with the other cards, and it has to beat all of them at once because the number
it must exceed is whatever `paintStack()` last wrote to the topmost item. The
title card's pen and buttons straddle its edge and hang outside its box, so
without the lift they are reachable only when the card happens to be on top
already. `!important` because the inline z-index it is overriding is written by
JavaScript, and an inline declaration cannot be beaten by a stylesheet any other
way.

**Inside one `.item`**: every mounted item is a stacking context of its own,
because `paintStack()` gives it a numeric `z-index`. So these numbers repeat
on every card on the board and never interact between two of them.

| z | what | declared in |
| --- | --- | --- |
| 4 | `.tour-mark`, a stop's number while the tour is edited | `item-chrome.css` |
| 3 | the title card's pen; and the controls raised over the grips: `.vbig`, `.wave`, `.vtrack`, `.card-link .card-name` | `canvas.css`; `items.css` |
| 2 | the resize grips and corner marks | `items.css` |
| 1 | the title card's strike-out gutter; `.far-head`; the ring drawn at `#world.zoom-far`; the flat shadow substitute under `[data-q-shadows="off"]` | `canvas.css`; `items.css`; `quality.css` |

`.feed-sticker` in `items.css` also carries a `2`, and it is the exception that
proves the arrangement: it is drawn on a Feed tile rather than on a board item,
so it is inside `#mobile-feed` at the root's `2` and has nothing to do with the
grips it shares a number with.

**Adding one.** Decide which of the four contexts the element is actually in
before choosing a number. The mistake this table exists to prevent is picking a
value from the wrong table, which produces an element that is either invisible or
permanently on top and no console anywhere will say so. New chrome that must
cover the panels goes above 40 and below 50; new board furniture goes at 5 beside
the marquee; anything that must cover *everything* is a `<dialog>`, not a bigger
number.

### The icons

Every icon in the app is a `<symbol>` in `web/assets/icons.svg`, reached by name:

```html
<svg class="ico"><use href="assets/icons.svg#i-note"/></svg>
```

`index.html` writes that by hand; `ui/menu.ts` builds it with `icon()`, which
`ui/fence-prompt.ts` imports so the offer under a rubber band and the
`Fence these 5` menu entry are one drawing. **A new icon is a symbol here and a
reference to it**, never a path pasted into a button, which is what this
replaced: twenty-four inline `<svg>` blocks, three of them the same close cross
and two the same pen, each a few characters from its twin because they had been
edited at different times, and stroke weights running 1.3 to 1.7 across the set.

The drawing spec is one CSS rule (`.ico` in `base.css`), and it can be, because
**a `<use>` renders its symbol into a shadow tree that inherited properties cross
and selectors do not.** Both halves of that are load-bearing:

- Inheritance is what makes the set a set. `fill`, `stroke`, `stroke-width`,
  the caps and joins, `currentColor` and custom properties all reach inside, so
  all of the drawings take their weight from one declaration, and an icon is the
  colour of the row it sits on without either knowing about the other. Every
  surface that had an opinion about size before the sprite existed still has it,
  because every one of those is an id selector and outranks `.ico`.
- The absence of selectors is what constrains membership. Anything whose
  *insides* are addressed from a stylesheet cannot live here. `#zoom-lock` had that problem: it is two
  symbols and two wrappers now, and `chrome.css` hides a wrapper rather than a
  path. Getting this wrong is silent: the rule matches nothing and the padlock
  draws both shackles at once.

The sprite is in `SHELL` in `web/sw.js`; without it an offline board opens with
every button blank. `tests/icons.test.js` checks that every reference resolves,
that nothing in the file is unreferenced, that no two symbols are the same
drawing, that every menu entry carries one, and that nothing new has been written
inline. A misspelled id is otherwise not an error anywhere: the browser finds no
such fragment and draws nothing.

A new rule goes next to the subsystem it styles. A new *file* is a `<link>` in
`index.html`, and nothing else by hand: `APP_CSS_ORDER` in `tests/helpers.js`
reads the links, and `tools/gen-shell.mjs` (run by `save.bat`) writes them into
`SHELL` in `web/sw.js`. `tests/sw.test.js` walks `assets/css` and fails on a
sheet nothing precaches.

---

## Invariants the tests enforce

- **No browser globals at import time.** Reaching for `document` inside a
  function is fine; reaching for it in a module body is not. The only exceptions
  are `main.ts`, `ui/appearance.ts` and `optimize/media-worker.js`, listed in
  `tests/imports.test.js`. Adding a fourth is a regression. The odd extension on
  the third is not a slip: it is fetched by URL at runtime as a *classic* worker
  and a browser cannot fetch a `.ts` file, which is also why it is the one module
  outside the bundle and named in `SHELL` on its own.
- **Every shipped asset appears in `SHELL` in `web/sw.js`** (`tests/sw.test.js`).
  That list drifted once and left a font uncached offline. What counts as a
  shipped asset changed when the bundle landed: the test walks `assets/css` and
  `assets/fonts` and **no longer walks `assets/js`**, because the modules under
  it are sources rather than assets: what the page loads is `assets/app.js`, and
  the shell names that one artifact plus the media worker beside it. The test
  gained a check that no `.ts` path ever appears in the shell, which is the guard
  against somebody re-adding the module list it used to walk.

  `web/lab.html` is the thing that arrangement has to keep possible: a bench for
  the palette extractor, deliberately out of the offline shell, sitting at
  `web/`'s top level only because the dev server's document root is `web/` and
  that is the one place a page can reach the real `ui/pigments.ts` rather than a
  copy of it. It is a single file with no module of its own under `assets/js`,
  which used to be because the walk would have demanded it be precached and is
  now because a module of its own would be a second thing to build. `robots.txt`
  deliberately does not block it: the `noindex` in its head has to be fetched to
  work, and a `Disallow` would stop the fetch that delivers it.
- **The layering graph is executable** (`tests/layers.test.js`), not advice.
- **Every icon reference resolves to a symbol in `assets/icons.svg`, and every
  symbol is referenced** (`tests/icons.test.js`). A misspelled fragment id is not
  an error in any browser (it draws nothing at all), so the check has to be here
  or it is nowhere. The same test holds the line the sprite exists to hold: no
  two symbols are the same drawing, and nothing new is written inline.
- **Every bundled `woff2` family has its licence file beside it**
  (`tests/fonts-license.test.js`). Geist shipped without one for several
  versions; the OFL requires it.
- `web/sw.js`'s `VERSION` and `web/assets/js/version.js` are bumped by regex at
  release. Do not hand-edit or reformat those lines.
- `web/assets/js/import/formats.ts` is generated. Regenerate it, never edit it.

Two optional runs sit beside the suite, neither required to contribute:
`npm run lint` (oxlint, correctness only, no formatter; adding one would be a
regression) and `npm run typecheck` (above). Both want `npm install`; `npm test`
never does. There is no browser-driven suite: what a headless test structurally
cannot see (pan and zoom, add/select/delete/undo, save → refresh → recover, and
that the app boots with a clean console) is checked by launching the app.

Tests are still not a substitute for looking: for canvas or storage changes,
launch the app and exercise pan/zoom, selection, save/open, refresh recovery and
the browser console.

---

## Why this is not built on a framework

It gets asked, so the numbers are here rather than in someone's memory.

Of ~31,600 lines of application code, about **11,500 are in modules that never
touch `document` or `window`**: struct reading, ZIP containers, OKLCh
arithmetic, spanning trees, packing. A view framework has nothing to say about
any of it.

Of the rest, most is imperative because the app is. `canvas/input.ts` runs one
Pointer Events pipeline where a synthetic event system would be the thing to
escape. `canvas/items.ts` detaches nodes by hand for memory reasons, the
opposite of a reconciler owning the tree. `canvas/viewport.ts` owns a single
composited transform a framework would have to be told not to touch. The media
modules must **not** remount, because remounting a `<video>` stops playback.

That leaves the genuinely view-shaped code (the panel, sidebar, menu, dialog,
search, bin, now-playing bar, mobile header) at roughly 5,000 lines, of which
maybe 3,000 is actual view. A rewrite would put 32,000 lines at risk to shorten
3,000, and would trade away the zero-runtime-dependency property that is the
project's whole shape.

There *is* a build step now, and it is worth being exact about what that does and
does not concede. It converts the source tree from the artifact into the input to
one, which is the trade the bundler was bought for. It does not put anything
between the app and the browser at runtime: nothing is fetched, nothing is
polyfilled, the only faces are the ones `THIRD-PARTY.md` lists, and the three
devDependencies are a linter, a typechecker and a bundler, none of which ships.
The property a framework would take is a different one (a reconciler owning the
DOM, a synthetic event system over the pointer pipeline, a component lifecycle
over the cull), and none of that is any cheaper to adopt for esbuild being in the
loop.

And the declarative layer a framework would sell already exists here:
`ui/settings-schema.ts` plus `ui/panel.ts` is data-driven UI with a test on it.

The one real gap, no compile-time safety, was closed with JSDoc and `checkJs`
over nine files, and then closed properly: the app is TypeScript. `npm run
typecheck` runs `tsc --noEmit` under `strict`, nothing is emitted, and no
TypeScript ships: esbuild builds the bundle, tsc only checks.

The types are all written, and the ledger that got them there is worth keeping
in view. A mechanical rename moved 104 modules in one step and left 4,935 errors
under `strict`; the unannotated ones carried `// @ts-nocheck` behind a ceiling
in `tests/ts-debt.test.js` that could only fall. It fell to zero, and that test
is now a plain guard against the pragma returning. So what the typecheck asserts
is the whole tree, clean under strict, with nothing excused. It paid for itself
on the first
run by finding `web-graph.ts` calling `corners()` and `pointInItem()` without
importing either: a `ReferenceError` out of `threads()` that stopped the
relationship web drawing past its spanning tree, silently, for the life of the
module.

The full reasoning, with per-module line counts, is in
`research/old/open-source-readiness-2026-08-02.md`.

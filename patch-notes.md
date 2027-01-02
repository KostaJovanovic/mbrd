# mbrd patch notes - the source

THE ONLY PLACE THE PAGE'S PROSE IS WRITTEN. `node tools/gen-patch-page.mjs`
builds one file from it, and that file may not be hand-edited:

  web/patch.html   the changelog as a document, dressed by the app's own sheets

/patch is a document and nothing else. It takes index.html's head - the fonts,
the whole cascade in order, and the pre-paint script that puts the reader's
saved look on the page - and then its own prose. No sidebar, no toolbar, no
board, no bundle. The one thing it borrows from the app is how it is printed:
the whimsy dial the reader set on their own board is already on the page, so the
changelog is a scrapbook at one end of that dial and a spec sheet at the other.

## What goes on the page, and what does not

**Write only what a person using the app would notice.** That is the whole
selection rule, and it comes first because it is the one this file used to get
wrong. A reader opens /patch to find out what is different for them. Bullets
about module splits, type migrations, test counts and layering rules do not
answer that. They bury it, and a page where the entries that matter sit among
the ones that do not is a page nobody finishes.

So: a feature, a repair somebody could have hit, or a speed-up somebody could
have felt. Nothing else. If a day has nothing in it for them, say so in one
plain line and move on.

**The cleaning simulator is never mentioned here, in any form.** Not the mode,
not the konami code or the seven taps that open it, not its tools, its dirt, its
sounds or the card a finished board is left. A thing found by accident stops
being found the moment a changelog names it, so the page stays silent about it
however large the day's work on it was. The archive carries that work instead.

**The long version is kept, and it is kept somewhere else.**
`research/patch-notes-full.md` holds every release at the length it was first
written at, the internal work included. It is an archive - nothing generates
from it - and it is where the whole story of a day lives, rather than the part
that changed what the app does.

## Versioning

`save.bat` stamps `COMMIT_COUNT` and `VERSION` into `web/assets/js/version.js` on
every commit. A version is the full release, a middle number and the commits
since either moved: `0.0.965`, then `1.0.0`, `1.0.1`. Option 8 in `save.bat` moves
the middle one. All new work goes into the group of the newest version, now 1.1,
under the `###` part it belongs to, until the maintainer starts another. The
groups of versions are the only ones that cover more than a day.
A group does not carry versions. It carries the total commit
count, which never starts again: the span of commits its day covers, so the high
end of the newest group equals `COMMIT_COUNT`. The page prints only the total,
straight off version.js, and no group's span. Never let the two drift.

Milestones are crowned, not reached. `RELEASE_COMMITS` in version.js holds the
commits that are full releases, and `MIDDLE_COMMITS` the ones that moved the
middle number, which `save.bat` adds by itself. To crown a full release, commit with `save.bat crown "message"`, which adds the number itself, and
give that day the boldest codename on the page. Under its `date:` it has a line
`letters: v1.0`, which prints the number and the codename as pictures in Collage
letters: `patch-v1.0.webp` and `patch-and-then-there-was-something.webp` in
`web/assets/img/`, made on /collage with no paper, no scraps, `Overlap` on, and
one `Weight` for both. The name is set in two rows, as tall as the number, with a
tenth of its picture left below the last line for the tail of a g. A middle
version has the line too: `letters: v1.1`.

## One group per day

A group is a single day, and every commit of that day falls in it. The day does
not break at midnight. It breaks at 09:00: a commit before 9am counts as the day
before, so work done at 5am on the 15th belongs to the 14th. Take each commit's
time from `git log --format=%ad` and move it back nine hours to find its day.

On each save, if the new commits share the top group's day, extend that group:
move its commit high end up, and add any bullets. If they open a new day, write
a new group above it.

The days are contiguous and they cover everything. Every commit from the first
to the current one falls inside exactly one day, so a gap in the record is
visible rather than plausible. Every day is a group, including a day that only
bumped the version or did work a reader cannot see. That day still carries a
codename and a single plain line that says as much.

## The shape of an entry

One `##` heading per day carries the codename, then two lines of metadata, a
lead, and the bullets:

    ## The Viewer
    commits: 131 - 176
    date: 12 August 2026

    - **Open one thing as big as the window will allow.** Documents and PDFs
      open properly, and the phone stopped copying the desk.
    - [new] **A PDF opens page by page,** so a long one starts reading before
      the whole file has been parsed.
    - [fix] **The note composer drew its sheet off to the left.** It sits under
      the card it belongs to now.

`commits:` is the span of commit numbers the day covers. `date:` is the single
day the group's commits fall on, as `13 August 2026` - a group is one day, so
the date is one date.

These make the bullets read like the rest of the site. Keep all of them.

**A lead opens every group.** On a quiet day it is one untagged bullet in bold
that says, in a sentence, what the day is for. A reader who stops there already
knows whether it matters to them.

**A long day folds.** Past eight bullets, the lead is a short paragraph instead,
two or three plain sentences about what was added. Under it stand the three to
five bullets that matter to the most people. Then a line that says `more:`, and
every other bullet after it, which the page keeps in a drop-down:

    ## The Viewer
    commits: 131 - 176
    date: 12 August 2026

    Open one thing as big as the window will allow. Documents, PDFs and Markdown
    open properly.

    - [new] **A PDF opens page by page,** so a long one starts reading at once.

    more:

    ### The phone and the desk
    - [fix] **The note composer drew its sheet off to the left.**

A bullet is in one place or the other, never both.

**Keep bullets short.** A highlight is two short sentences, up to 25 words. A new
thing is one sentence, up to 20: what you can do now, not every option. A fix is
one line, up to 12: what works now, not how it used to break. Keep more only
where somebody has to act, or where a number is the news. Repairs to something
that is new in the same group are left out, and like ones are put together.

**What the page folds by itself.** The groups down to the last one with `letters:`
stand open. There each `###` under `more:` is a row of its own with a count, its
fixes last, and more than two of them behind one more row. Older groups are
folded by month.

**A highlight can have a picture:** an indented line under the bullet,
`![what it shows](file.avif)`, with the file in `web/assets/img/`, 576 by 360.

**Bold the thing each bullet is about.** The feature, the format or the part of
the app that changed goes in `**bold**` at the front, so a reader skimming the
bold runs reads the day as a list of what moved.

**Group a busy day under `###` subheads.** Once a day touches three or four
unrelated areas, a flat list of ten bullets is a wall. Break what is under
`more:` into named parts
- `### The Timeline`, `### The picture viewer` - each a short run of bullets on
one theme. A quiet day needs none.

## Codenames

Every group carries one, a quiet day included. One to three words, Title Case,
punchy and plain, tied to the headline change - `The Viewer`, `Both Hands`,
`Off This Machine`, `Face Up`. Never reuse a name. Save the boldest for a
crowned milestone.

## The three tags

`[new]`, `[fix]` and `[faster]` lead a bullet, and there are only three on
purpose: a set that grows past what the eye tells apart at a glance is a legend,
and nobody reads a legend on a changelog.

- `[new]` - a feature or a capability that was not there before.
- `[fix]` - a repair to something that was meant to work and did not.
- `[faster]` - a speed-up or a size cut somebody could feel.

A bullet with no tag is prose about the day as a whole: the lead line, or a
housekeeping note. Lead a housekeeping note with its own bold phrase -
**`Maintenance:`** for internal work a reader should see named rather than spun,
**`Credit where it is due:`** for a borrowed idea or a vendored library.

## Tone

Written for somebody who uses the app and does not read the code. Say what is
different for them, not what was refactored. Lead with the benefit. Keep
sentences short, concrete and calm. Be honest: a trivial or internal day gets a
plain `Maintenance` line, not spin.

British spelling, to match the rest of the app: colour, organise, centre. The
one place American spelling is allowed is inside backticks, where a label is
quoted as it appears on screen - the button really does say `Optimize`.

## Marks and links

Use `**bold**` for the thing a bullet is about, `_word_` for the one
accent-coloured word, and backticks for a literal string from the interface. A
bullet may wrap: an indented line continues the one above it, folded with a
single space, and the page picks its own line breaks from the width it is read
at.

Separators are ` - `, a spaced hyphen. Bullets do not link out: name a feature
in bold rather than linking it. The only links the page carries are its own way
back to the board.

## Do not

- Do not use an em-dash or an emoji; the whole repository is em-dash-free on
  purpose.
- Do not leave a commit out of a day, or let the newest group disagree with
  `COMMIT_COUNT` in version.js.
- Do not hand-edit `web/patch.html`; it is generated. Write here, then run
  `node tools/gen-patch-page.mjs`.
- Do not fill the page with work a reader cannot see. The long record, internal
  work included, lives in `research/patch-notes-full.md`.

## Releases

## Call your friends.
commits: 1105 - 1175
date: 30 December 2026 - 1 January 2027
letters: v1.1

Work on one board together, live, with no account. The board stays on the machine
of whoever hosts it.

- [new] **Several people on one board at once,** each with a cursor in their own
  colour. Press `Collaborate` in the sidebar, then `Host this board`.
  ![A board of flowers with the cursor and the selection of somebody called Ana](patch-together.avif)
- [new] **Nobody comes in without you.** Send a link or a short code, then press
  `Allow` for each person.
  ![The card at the top right with somebody waiting to join, Deny and Allow](patch-allow.avif)
- [new] **Type in one note or document together,** and see where everybody is
  writing.
  ![A note with the places of Ana and Marko marked in it](patch-typing.avif)
- [new] **Your files go straight to your friends,** and never through a server of
  ours.
- [new] **Comments,** pinned to a card or a place, are saved with the board. They
  work on a board of your own too.

more:

### Hosting and joining
- [new] **Everything about working together is in one pop-up.** `Collaborate` has
  the code, the links, and everybody here circling the board's title.
- [new] **Whoever wants to join slides in at the top right** for five seconds, then
  waits in `Collaborate`.
- [new] **There are two links:** one to edit, and one only to look. `New link` ends
  the old ones.
- [new] **`Join with a code` takes eight letters and numbers.** The code is new each
  time you host.
- [new] **A link opens in the browser,** or in the Windows and Android apps.
- [new] **Somebody you let in once comes back without asking.** To take
  somebody off, pick them in `Collaborate` and press `Remove`.
- [new] **Everybody can go into the boards inside the board,** each on their own.
- **Others are on the board only while you host it.** mbrd asks before you open
  another board or do anything else that would put them off.
- [new] **Friends can join from more phone networks,** ones that drop an ordinary
  direct connection.
- **Some networks still block it,** and somebody on one cannot join.

### Working together
- [new] **Undo takes back only your own steps.**
- [new] **Lock a card you added,** and only you and the host can change it.
- [new] **The drawer says who binned a card.** A small (!) on it means somebody
  binned one of yours.
- [new] **Everybody can add files.** One over 50 MB waits for the host to allow it.
- [new] **Chat while you work.** Its button counts what you have not read. The chat
  is gone when hosting stops.
- [new] **`Keep a copy` makes the board one of your own** when you are a guest.
- **A document near 1 MB or larger** is written in by one person at a time.
- **The Timeline cannot be moved while you host.**

### Colours and stickers
- [new] **Colour swatches are redrawn for each `Whimsy` level:** a stroke of paint, a
  card full of colour, or a huge number.
- [new] **Double-click a swatch to copy its colour** as HEX, RGB, HSL, HSB, CMYK or
  OKLCH, or to change it.
- [new] **The drawer and the stickers match the other panels,** with each thing on a
  tile of its own.

### Around the app
- [new] **`Open` shows all your boards,** with a search at the top. Files, the boards
  folder and the cloud are at its foot.
- [new] **`Find old boards` works on the website too,** and brings over what this
  browser kept at the old address.
- [new] **mbrd has moved to `mbrd.app`.** The old address offers to bring your
  boards over.
- [new] **`Cloud` in the sidebar holds all your cloud accounts,** where `Sync`
  was. Each Google account keeps its own list of boards.
- [new] **The board list says more:** `Created` and `Size` columns that sort, and
  `Details…` in each board's menu.
- [new] **The portable app also lists the boards on the computer.** One button
  copies a board either way.
- [new] **These notes have pictures** of mbrd as it was at each release, back to its
  first day.
- [new] **The privacy page lists every open source licence** mbrd relies on.
- **`Add font` has a row of its own** in the sidebar.
- **Flowers and paper lie behind these notes and the privacy page** only with
  `Quality` at Full.

### Phone
- [new] **Swipe across the sidebar** to go between `Board`, `Look` and `Settings`.
- [new] **Menus are easier to press,** with bigger rows, words and icons.
- [new] **Nearly every sticker is in view at once.**
- [fix] **A slider stays whole on the screen** while you drag it.
- [fix] **`Open folder` on Android no longer asks for a permission** it cannot give.

## And then, there was something.
commits: 800 - 1104
date: 2 - 30 December 2026
letters: v1.0

mbrd 1.0 has a calmer look, far faster boards, and Google Drive in its desktop
and Android apps. Your own photos and words can decorate the board.

- [new] **A calmer look.** Boards start in plain grey, then take their colours from
  your photos once there are three.
  ![A grey board of photos, notes, a sound, a palette and a 3D lamp](patch-look.avif)
- [new] **Wallpapers made of real photographs:** 78 flowers, feathers, leaves and
  stones, or pictures of your own.
  ![A pale green board of flower photos with large crystals at both sides](patch-wallpaper.avif)
- [new] **Turn your words into a collage** of flowers, leaves and stones. Put it on
  the board or save it as a picture.
  ![The word flowers, each letter filled with small flowers](patch-collage.avif)
- [new] **Google Drive works in the apps.** Keep every board in sync, and edits from
  two devices are put together.
- [new] **The Android app fills the whole screen,** behind the clock and the camera,
  and takes photos straight onto the board.
- [faster] **Big boards move at least five times faster** with a mouse in Chrome,
  Edge and the Windows app: 42 to 221 frames a second with 500 cards.

more:

### Look and sidebar
- **Panels, cards and menus are redrawn,** and the dark theme is charcoal rather
  than brown.
- [new] **`Neutral` is a new palette,** grey all over. Boards with a palette of
  their own keep it.
- [new] **Every font works for titles and for text.** Vollkorn, Source Serif 4, IBM
  Plex Sans, Overused Grotesk and Unbounded are new.
- [new] **The sidebar reads like the right-click menu,** and settings that belong
  together sit together.
- [new] **Tap a slider's name to put it back** to its default. `Whimsy` and
  `Quality` stay where you set them.
- [new] **`?` shows every keyboard shortcut.**
- [new] **`Show ruler` in Look** puts a scale bar above the zoom buttons.
- [new] **A new app icon:** a letter m made of flowers, with twelve more under
  `App icon`.
- [new] **The loading screen spells mbrd in Collage letters** that keep changing.
- [new] **`Force dark mode` in Debug** shows every board dark, or black for an
  AMOLED screen, and changes none of them.
- **The interface makes no sounds any more.**
- **The paper settings are in Debug now,** and the sliders for grid strength, grid
  weight and panel width are gone.
- [fix] **A dropdown answers along its whole row,** and a second press closes it.
- [fix] **Long menus keep their round corners while they scroll.**
- [fix] **Icons sit in the middle of their buttons** in Edge and Firefox.
- [fix] **Notes no longer flash dark in Firefox** when the dark theme goes off.
- [fix] **The Look tab says what an empty board is wearing.**

### Wallpaper and collage
- [new] **`Choose a picture…` in Look** shows each wallpaper whole as you try it.
- [new] **`Add your own…` makes a wallpaper of up to 60 pictures,** with the subject
  cut out of each. A GIF keeps moving.
- [new] **Arrange a wallpaper by hand on a computer:** move, size and turn each
  piece, or drag in more.
- [new] **Phones have wallpaper too,** with `Quality` at Full. It slides away as you
  zoom in.
- [new] **Wallpaper moves gently:** stems swing, stones settle, and feathers and
  leaves drift down.
- [new] **Make a collage without a board at /collage,** and send the link to anyone.
- [new] **`Your cut-outs` keeps every cut-out you make,** on every board. Turn them
  into letters or a wallpaper.
- [new] **Put a cut-out right with a brush.** Scribble over a thing with `Object` to
  remove it or bring it back.
- [new] **Cut-outs have cleaner edges,** and separate things in one photo become
  separate cut-outs.
- **Credit where it is due:** the wallpapers are inspired by the work of Andrew
  Zuckerman.
- [fix] **Choosing a wallpaper can be undone.**
- [fix] **No piece of a wallpaper blinks out** as you zoom in.
- [fix] **The axis lines go behind the wallpaper.**

### Boards and cards
- [new] **The board list is tiles or a list you can sort,** with search from nine
  boards up. `Ctrl+B` opens it.
- [new] **Every board has a `⋯` menu** to rename it, duplicate it, delete it or open
  an earlier version.
- [new] **YouTube and Spotify cards have a player bar,** with pause and a seek
  line. YouTube now plays in the desktop app too.
- [new] **Delete acts at once and offers `Undo`.** Hold a board, or `Ctrl` and click,
  to pick several.
- [new] **Type a whole command in the search on `S`:** `note buy paint`, `zoom 150`,
  or `open` and a board's name.
- [new] **The Timeline says what each step did,** to which card and when.
- [new] **`Arrange by` puts any layout in order,** by colour, date, type, tag or
  size.
- [new] **Double-click empty board and drag** to select the cards you draw around.
- [new] **Record a voice note** with `Voice note`, under `Files`.
- [new] **Copying a photo copies the picture itself,** so it pastes into other apps.
- [new] **Click a fence, then drag it from anywhere inside.** Fences are redrawn,
  and connection lines go round them.
- [new] **An old TV comes on beside your cards once in a while,** with short, silent
  ads for five websites. `Remove` takes it off every board.
- [new] **The hint cards on a new board have buttons:** `Drop files`, `Add a link`
  and `Write a note`.
- **The example board is new:** a page of pressed flowers, with a tour.
- **A new board starts with its axes off.** `Show axes` brings them back.
- [fix] **New notes and links step off the card already there.**
- [fix] **Cards that only touch are no longer pushed apart** by an anchored one.
- [fix] **`Rearrange` carries a fence's cards along with it.**
- [fix] **A pinned note dropped somewhere else stays loose for ten seconds.**
- [fix] **Pin and anchor badges stay one size while you zoom.**
- [fix] **A key press no longer draws a blue outline round the board.**
- [fix] **`Find` calls an unnamed note by its first line.**
- [fix] **A tour's caption never covers its card.**
- [fix] **Pictures in the board list show the whole board.**
- [fix] **Notes keep their formatting,** and `Cancel` in a note cancels.
- [fix] **Nested lists and screenplays survive an edit** in the text editor.
- [fix] **Tours and the Playlist's order are saved.**
- [fix] **A board inside a board survives an undo.**

### Drive and saving
- [new] **`Keep all boards in Drive` sends every board by itself.** `Leave out of
  Google Drive` keeps one here.
- [new] **Boards in Drive show their name and picture** on your other devices.
- [new] **Earlier versions are kept in Drive for 30 days.**
- [new] **The apps stay signed in to Google Drive** until you log out. They used to
  ask again every hour.
- [faster] **Pictures go up to Drive four at a time.**
- [new] **`Is my work saved?` is one answer:** whether, where, and how much room it
  takes.
- **An empty board is no longer saved.**
- [fix] **`Stop sharing` really stops a link.** Before, anyone who had it could still
  open the file.
- [fix] **`Clear everything` in a browser deletes your other boards too,** and says
  what goes.
- [fix] **A board that will not open is never written over.**
- [fix] **Work done in two tabs is kept,** as two boards if need be.
- [fix] **A board changed on another computer is left alone,** and yours is saved
  beside it.
- [fix] **A rename or a save lands on the right board** while you switch between two.
- [fix] **What you undid stays undone after a reload.**
- [fix] **Renaming a board keeps its earlier versions** in the apps.
- [fix] **Emptying the drawer keeps the fonts and wallpapers** the board still uses.
- [fix] **A viewing copy leaves out the history and deleted cards** of the boards
  inside it.
- [fix] **Opening another board during a sync leaves no pictures out** of Drive.
- [fix] **Boards keep going to Drive by themselves,** and two tabs can no longer
  overwrite each other there.
- [fix] **Old boards are never dropped unasked** when the browser's board list is
  full.
- [fix] **mbrd asks before closing when a save failed,** and dropped files are kept
  until the board is saved.
- [fix] **`Save` on the web works again as soon as the board changes.**
- [fix] **Older versions of mbrd can open new boards** with the Timeline unlocked.

### Phone
- [new] **Turn the phone sideways** and every tool is in view along the bottom.
- [new] **Put a board on your Android home screen** as a widget. Hold the app's icon
  for `New note` and `Take photo`.
- [new] **Share from another app to the board you pick,** on Android 10 and later.
- [new] **mbrd no longer asks for access to all your files** on Android 11 and
  later. After a reinstall, `Find old boards` in the board list brings yours back.
- [faster] **Zooming and panning are far smoother.** Pinching out on a Galaxy S22+
  went from 37 frames a second to over 80.
- [faster] **Big boards open about twice as fast** in the Android app.
- [fix] **Cards no longer blink, flash white or lose their text** while you zoom.
- [fix] **The pen bar and tall menus fit the screen.**
- [fix] **A bad link shared from another app no longer closes mbrd.**
- [fix] **The welcome cards are big enough to read** on a first visit.
- [fix] **File managers offer mbrd for a `.mbrd` file,** and cancelling `Open` no
  longer shows an error.

### Desktop
- [new] **Keep your boards in any folder** with `Boards folder` in Settings.
- [new] **Open several boards at once,** each in its own window, with `Ctrl+Shift+N`.
- [new] **Keep a board over your other work** with `Stay on Top` in the View menu. It
  can be see-through on Windows and Mac, and let clicks through.
- [new] **A fence can watch a folder.** Right-click it and pick `Watch a folder…`,
  and new files land in the fence.
- [new] **`Open in another app…` on a card** opens its file, and what you save there
  comes back.
- [new] **Drag a card out of the window** to drop its file in a folder or an app.
- [new] **An AI app such as Claude can work on your boards,** once you turn it on in
  Settings. What cannot be undone waits for your yes.
- [new] **Finer cut-outs.** The first one downloads a model of about 220 MB.
- [new] **Updates run in one pop-up,** and Windows keeps the old version until the new
  one is ready.
- [faster] **Most Windows updates are a small download,** about 3 MB when only the
  app's own code changed. The apps are smaller too.
- [new] **Your last boards are on the app's icon.** Right-click it in the taskbar or
  the Dock.
- **The title bar shows the board's name,** with a dot while there are changes to
  save.
- [fix] **The board list no longer downloads boards kept only in OneDrive.**
- [fix] **The portable app opens while an installed mbrd is running.**
- [fix] **`Ctrl+R` saves first.**
- [fix] **A save Windows refuses for a moment is tried again.**
- [fix] **A download that stalls or fills the disk stops cleanly.**

### Speed
- [faster] **A folder of photos is on the board almost at once:** 459 in under three
  seconds. You can work while they sharpen.
- [faster] **Moving around close up no longer slows down on a big board.**
- [faster] **Selecting, deleting and rearranging** hold a full board up for much less
  time.
- [faster] **Tagging, anchoring and undoing many cards** is at least five times
  faster.
- [faster] **The eraser keeps up on big drawings.**
- [faster] **A board with many lines no longer freezes after each move.**
- [faster] **The apps open a large board in about half the time:** 0.9 seconds rather
  than 1.7 for 300 MB.

### Files and export
- [new] **`Export as…` is one box for Image, PDF and SVG,** and its preview is the
  file itself.
- [new] **`Transfer all to app` on the website** puts every board, cut-out and setting
  in one file for the app.
- [new] **`Get the app` under `Export`** has the download for your device.
- [new] **GLB and glTF models wear their own colours.**
- [new] **Slide a model across its card** with the right button or two fingers.
- **Text files keep their own look when zoomed out.**
- **`New LaTeX document` is gone.** LaTeX files you add still open.
- [fix] **Moving PNGs, GIFs and WebPs keep moving,** after `Optimize` too.
- [fix] **One file that will not open no longer stops the others.**
- [fix] **More files draw as they should:** IGES, Collada and STEP models, Android
  packages and e-books.
- [fix] **Videos the browser cannot play show their picture again.**

## Short Menu
commits: 799
date: 8 November 2026

- **A right-click on a card opens a short menu, with everything else one press
  away.**
- [new] **Copy, Paste, Open and Tags are a row of icons at the top,** always in
  the same places.
  ![The short menu on a photo, with a row of icons at its top](patch-798-short.avif)
- [new] **`More options` turns to the full menu,** and `Shift` with a
  right-click goes straight there.
  ![The full menu on the same photo](patch-798-more.avif)
- [fix] **Cut and paste moves a card without leaving a copy in the bin.**
- [fix] **A board card's picture fills its window** when you leave that board.
- [fix] **The path back from a board inside a board fades out** under the
  sidebar.
- **`Rename` has a new icon,** a text cursor.

## Matching Set
commits: 798
date: 6 November 2026

- **Two repairs: the first visit after an update, and boards kept in Drive.**
- [fix] **The first load after an update on the web** no longer mixes two
  versions.
- [fix] **One damaged picture in Drive no longer spoils a synced board.**

## In Step
commits: 794 - 797
date: 5 November 2026

- **Nothing in the app changed.** These notes were brought up to date.

## Themed Icon
commits: 793
date: 4 November 2026

- **On Android, the mbrd icon joins a themed home screen.**
- [fix] **With themed icons on (Android 13 and later), the icon takes the
  home screen's colour.**

## Up to Date
commits: 791 - 792
date: 30 October 2026

- **These notes were brought up to date, and a slider on a phone stopped
  flashing the board.**
- [fix] **The phone's panel stays see-through while you drag a slider,** until
  your finger lifts.
  ![The Whimsy slider on a phone, with the board in sight behind it while it is dragged](patch-792-slider.avif)

## Belt and Braces
commits: 781 - 790
date: 29 October 2026

A round of repairs. Boards on a phone are saved more safely, broken files are
turned away plainly, and four file types draw as they should.

- [fix] **A phone that loses power mid-save** keeps the last good copy of the
  board.
- [fix] **A backup opened from `Earlier versions` stays a backup** when you edit
  it.
- [fix] **A broken 3D model or cover picture says it is broken.**
  ![A 3D shell beside a card that says the file is not a glTF file](patch-790-broken.avif)
- [fix] **`Stop syncing` stops,** even while an upload is under way.

more:

### On a phone
- [fix] **The bin keeps a board for 30 days from when it was binned.**
- [fix] **Boards made after `Not now` stay with you** when you allow the folder
  later.
- [fix] **A board already in the folder is not copied again** when a file manager
  opens it.
- [fix] **A rename that only changes capitals works.**
- [fix] **Declining an update's install** brings the offer back.

### Opening files
- [fix] **A small file built to stall the app no longer freezes it:** PureRef
  boards, STEP models and spreadsheets.
- [fix] **IGES arcs and nested AMF models are drawn properly.**
- [fix] **Cover art is found in more MP3s.**
- [fix] **Each spreadsheet sheet shows under its own tab's name,** in order.
  ![A spreadsheet open in the viewer, with the sheets Cabin and Food](patch-790-sheet.avif)

### The desktop app and syncing
- [fix] **Two settings saved at the same moment both stay readable.**
- [fix] **`Optimize` checks the video encoder it downloads.**

## Hand Picked
commits: 779 - 780
date: 27 October 2026

- **Each palette opens with a wallpaper piece of its own.**
- [new] **Every palette starts on its own piece, in its own colours:** Papyrus
  the anthurium, Absinthe the monstera, Orca the sea holly.
  ![The same board in Papyrus with flowers, Absinthe with monstera leaves and Orca with sea holly](patch-780-palettes.avif)
- [new] **`Black and white shadows` in Settings > Debug** makes shadows black on
  a light sheet and white on a dark one.

## Steady Dashes
commits: 778
date: 23 October 2026

- **Hint cards hold still through a zoom, and the title card keeps its outline.**
- [new] **`Colour the board to match` in Settings > Debug** puts the board in
  the colours of a wallpaper piece you pick, and back again.
- [fix] **A hint card's dashed edge keeps its width** when a zoom ends.
  ![A new board with its three dashed hint cards and the whimsy dial](patch-778-hints.avif)
- [fix] **The title card and the whimsy dial keep a faint outline** at Light
  quality or with shadows off.

## Clear Edges
commits: 776 - 777
date: 21 October 2026

- **No wallpaper on a phone-shaped window.**
- [fix] **A window shaped like a phone, either way up, draws no wallpaper,** and
  its rows leave the panel.
  ![Three boards at Softish in phone-shaped windows, with no wallpaper](patch-777-phone.avif)

## Greenhouse
commits: 741 - 775
date: 20 October 2026

Softish gets a wallpaper at the edges of the window. A board made in a newer
mbrd asks before it opens, and the web version updates itself at a quiet moment.

- [new] **Softish has wallpaper graphics:** plants, stones, crystals and
  feathers at both edges of the window, in the palette's colours. They never go
  into an export.
  ![A sea board at Softish with a wallpaper piece at both edges](patch-775-wallpaper.avif)
- [new] **`Add your own...`** cuts the subject out of a picture and puts it on
  the edges.
- [new] **A board saved by a newer mbrd asks before it opens.** `Open anyway`
  never writes over the newer file.
  ![The question for a board made in a newer mbrd, with Open anyway](patch-775-newer.avif)
- [new] **On the web a new version loads at the next quiet moment,** without a
  message first.
- [faster] **Switching between light and dark starts at once** in the desktop
  app, Chrome and Edge.

more:

### Wallpaper graphics
- [new] **Middle and Harsh can wear one too,** with `Wallpaper graphics` in Look.
- [new] **The wallpaper follows the zoom.** Zoom in and the pieces slide out past
  the edges.

### Opening and updating
- [new] **`Check for updates` on a board from a newer mbrd** updates at once,
  then opens the board again.
- [fix] **`Check for updates` works on the web.**

### The desktop app
- [fix] **The title-bar menus match the app's own menu** in every look.

### On a phone
- [new] **A pinch on the controls over the board zooms the board,** not the whole
  app. The sidebar, panels and menus still zoom the page.
- [faster] **Panning at 100%, flinging and pinching out are smoother.** On a
  Nothing Phone (4a), missed frames on that pan fall from 29% to 18%.

### On the board
- [fix] **The grid's dots no longer stretch during a zoom** below Full.
- [fix] **A resized picture can go back to the size it was placed at.**
- [fix] **The board no longer jumps every fifteen seconds** with the Timeline
  open.

## High Refresh
commits: 732 - 740
date: 17 October 2026

- **The Android app runs at 120 Hz on a screen that can, and a zoom on a phone no
  longer loses pieces of the board.**
- [new] **`Open benchmark board` in Settings > Debug** opens about 120 cards to
  try gestures on.
  ![The benchmark board, full of coloured cards](patch-740-bench.avif)
- [faster] **Panning a board with fences on a phone runs at full speed.** With two
  on screen, a Nothing Phone (4a) misses 2% of frames rather than 20-28%.
- [faster] **A long zoom no longer stutters.** Photos sharpen once the board
  stops.
- [fix] **Cards, menus and bars no longer blink out** while you zoom.
- [fix] **The paper texture moves with the board** at every quality.

## Canvas First
commits: 728 - 731
date: 16 October 2026

- **Phones open on the canvas rather than the Feed, and the Android app's first
  screen looks like the app.**
  ![The canvas on three phones, at Softish, the middle and Harsh](patch-731-canvas.avif)
- [new] **The Android storage screen wears the app's palette,** light and dark,
  and a `(?)` says what `Allow` and `Not now` do.
- [faster] **Balanced runs smoother on a phone.**

## Caught Up
commits: 726 - 727
date: 15 October 2026

- **Nothing in the app changed.** These notes were brought up to date.

## Right Names
commits: 706 - 725
date: 14 October 2026

- **The `System` tab is now `Settings`, and exports, copying and quick taps are
  repaired.**
  ![The sidebar with its Settings tab open](patch-725-settings.avif)
- **The `Sounds` slider is in the Debug fold,** and `Clear everything` sits below
  it.
- [fix] **`Export a copy` in the apps writes a copy and nothing else.** The next
  Save still goes to the board's own file.
- [fix] **Saved images and PDFs keep the letters of the board's name,** Cyrillic
  and accented ones included.
- [fix] **Copy works when the app is opened from another machine** on the same
  network.
- [fix] **A very quick tap no longer gets lost** on a 3D model or in the viewer.

## Margins
commits: 705
date: 13 October 2026

- **Maintenance:** comments inside the app were trimmed, with nothing to see.

## Flat Top
commits: 690 - 704
date: 9 October 2026

- **`Rearrange` under the title card gets a proper top edge.**
- [new] **`Select multiple` clears the screen for picking.** Drag bare board to
  move around, and press `Done selecting` to finish.
  ![Four cards picked, with only the Done selecting button over the board](patch-704-select.avif)
- [fix] **The top row of a spiral or a scatter is level** with `Keep cards below
  the title card` on.

## Boards Within
commits: 648 - 689
date: 7 October 2026

A board can hold boards of its own, and cards move between them. Obsidian's
canvases and PureRef's scenes come in, and there is a colourblind mode.

- [new] **`New board inside` makes a board within this one.** Double-click to open
  it, and `Up a level` (`Alt+Shift+Up`) to come back out.
  ![A board of sea photos with a smaller board as a card on it](patch-689-card.avif)
- [new] **Cards move between boards.** Hold a dragged card over a board card, or
  use `Move into` and `Move up a level` in its menu.
- [new] **Obsidian's canvases work both ways.** Drop in a `.canvas` file, or write
  one with `Save as JSON Canvas`.
- [new] **PureRef files come in.** A dropped `.pur` lands with its pictures where
  PureRef had them.
- [new] **Find takes colour words,** such as red, pastel or a hex code, and finds
  the swatches and pictures with that colour.
  ![Find with the word orange typed, and the jetty and the jellyfish under it](patch-689-colour.avif)

more:

### Boards inside boards
- [new] **A trail shows the boards above the one on screen,** and `Back` comes up
  a level.
  ![Inside that board, with the trail back at the top left](patch-689-inside.avif)
- [new] **A board inside another wears the look of the one holding it** until you
  give it its own.
- **An mbrd from before today cannot open a board with boards inside it.**

### Bringing work in and out
- [new] **`Save SVG`** saves the board as a file that stays sharp at any size in a
  browser.
- [new] **Four starter boards:** a moodboard, a character sheet, a project brief
  and a reference grid.
- [fix] **`Save image` and `Save PDF` look like the board** at every whimsy level.

### Finding and getting around
- [new] **`Alt` and an arrow move to the next card that way.**
- [new] **`Earlier versions` on the shelf opens an older copy of a board.** The
  apps keep ten a board, and the web five.
- [fix] **`Rearrange` centres the cards under a title card kept on top.**

### Everything else
- [new] **Colourblind mode, under System,** redraws the interface's colours and
  names the colour of every swatch.
- [new] **Serbian and Macedonian Cyrillic are set in the app's own type.**
- [new] **A YouTube or Spotify card asks for its title and cover** only once you
  press play.
- [new] **`Check for updates automatically` in the apps,** on by default.
- [new] **Credits says why the app exists,** and what it is made with.
- [faster] **The Android app is smaller.**
- [fix] **A mouse wheel on Linux zooms however slowly it is turned.**
- [fix] **Changing the whimsy into or out of Harsh is one undo.**
- **Drawing is not ready yet.** A pen, a highlighter and an eraser wait behind
  `Enable drawing` in the Debug fold.

## Front Door
commits: 646 - 647
date: 6 October 2026

- **Nothing in the app changed.** The project's page on GitHub now speaks to
  people using mbrd, with where to download the apps at the top.

## Open Book
commits: 600 - 645
date: 5 October 2026

Every command is one search away, and a LaTeX file opens beside a live preview.
An example board explains the app, and the apps keep backups of every board.

- [new] **`S` opens a search over every command** at the pointer.
  ![The command search open over a board](patch-645-search.avif)
- [new] **A LaTeX editor:** a `.tex` opens beside a live preview. Maths is typeset
  there and in Markdown.
  ![A LaTeX file about tides beside its typeset page](patch-645-latex.avif)
- [new] **An example board explains the app with a tour of its own.** Help > Take
  the Tour plays it.
  ![The example board, with notes that say how the app works](patch-645-example.avif)
- [new] **The apps keep the newest ten backups of every board,** and a board whose
  page crashes reloads itself.
- [new] **Delete says what it deleted, with an `Undo`.**

more:

### The board
- [new] **Nudge, fit and fence from the menus,** and `Gather and fence` cards too
  far apart.
- [new] **More ways to select:** by tag, more like these, and `Invert selection`.
- [new] **The Join tool has a flyout** to join the selected, join everything, or
  remove connections.
- [new] **`Alt`+drag leaves the original and carries a copy.**
- [new] **Align, Distribute and Same size bring the notes stuck to the cards.**
- [new] **A fence that moves carries the anchored cards inside it.**
- [new] **A tap on a binned card puts it back,** and `Restore all` puts back every
  one.
- [new] **Dropping several board files offers to merge each.**
- [new] **Your boards have a right-click menu** with `Duplicate board`.
- [new] **A timeline step's menu can select what it changed,** and zoom to it.
- [fix] **Dropped, pasted and restored cards land clear of the others.**
- [fix] **A card's caption keeps its extension in view.**
- [fix] **A scroll-wheel notch zooms at once again.**

### Motion
- [new] **The viewer closes back into its card,** and the note composer flies from
  and to its note.
- [new] **With reduced motion on, things fade** rather than slide.
- [fix] **On Softish a dragged card no longer bounces** when you put it down.

### Viewer and darkroom
- [new] **The viewer has a `⋯` menu** with `Edit picture` and a delete.
- [new] **`Open these` looks through just the selection.**
- [new] **Darkroom crop shapes** Original, 1:1, 4:5 and 16:9 hold while you drag.
- [fix] **A zoomed picture in the viewer pans in Firefox again.**
- [fix] **One darkroom `Apply` is one undo step.**

### Text and documents
- [new] **Markdown reads Obsidian's:** wikilinks, embeds, highlights, callouts,
  footnotes and more.
- [new] **The text editor zooms its page,** from the status bar or with
  `Ctrl`+wheel.

### Keeping your work
- [new] **On the web a new version loads itself at a quiet moment,** the board
  stored first.
- [new] **A second tab on the same board says its changes are not kept** until the
  first closes.
- [new] **`Report a problem` copies the details** and opens the issues page to
  paste them into. It sends nothing.
- [new] **`Tab` and `Shift+Tab` step through the cards** and say what each is.
- [new] **The privacy page names every place the app connects to.**

## Second Try
commits: 597 - 599
date: 5 October 2026

- **A picture that arrived as a plain card can be tried again.**

- [new] **A picture the browser could not draw has a `Retry` button,** such as a
  HEIC or a camera RAW. The card keeps its place, width, name and tags.
  ![A card for IMG_0412.heic with a Retry button](patch-599-retry.avif)

## Elbow Room
commits: 586 - 596
date: 3 October 2026

- **A board can push its overlapping cards apart by itself, and selecting several
  cards on a phone is easier.**
- [new] **`Nudge board` pushes overlapping cards apart** by as little as it takes.
  Anchored cards stay put.
- [new] **Every board in the list has a picture,** one made on another machine
  included.
  ![The board list with three boards, each with its picture](patch-596-boards.avif)
- [new] **With a card picked, hold a second one to start a group.** Drag bare board
  to pan and keep the group. A tap puts it down.
- [new] **At `Full`, pictures stay sharp down to 20%,** and sharpen as you zoom with
  a mouse or trackpad.
- [new] **A click on a fence's body picks the fence.**
- [fix] **A photo zoomed in close no longer blinks blank.**
- [fix] **On a phone, a fingertip no longer resizes a small card** below 30% zoom,
  and the crop frame drags about twice as smoothly.

## Small Mercies
commits: 553 - 585
date: 2 October 2026

Small things that should already have worked: keys for the tools that had none,
undo that says what it did, and copies that survive a change of board.

- [new] **A copy made on one board pastes on the next,** pictures and all.
- [new] **Undo and Redo say what they just did,** and large changes carry an `Undo`
  on their message.
- [new] **A card's own file can be saved,** from its menu or the viewer. On a phone
  it can be sent to another app.
- [new] **Keys for the tools that had none:** `N` writes a note, `J` is Join, `L`
  anchors, and `Ctrl+G` fences the selection.

more:

### Keys
- [new] **`Escape` during a drag puts the cards back.**
- [new] **`?` opens the keyboard shortcuts.**
  ![The list of keyboard shortcuts in the sidebar](patch-585-keys.avif)
- [new] **`Shift` keeps a dragged card on one line,** `Shift+F` frames the
  selection, and `1` zooms to 100%.
- [new] **`]` and `[` bring to front and send to back.**
- [new] **The Menu key and `Shift+F10` open the right-click menu.**
- [new] **`Ctrl+F` opens Find on the board,** and `Shift+Enter` selects every match.
- [fix] **A held arrow key is one undo step.**

### Picking and editing
- [new] **A note's colour can be changed after it is written.**
- [new] **A `Select` fold on the card menu** picks every card of the same kind, in a
  fence, or joined to this one.
  ![The menu of a photo with Select open](patch-585-select.avif)
- [new] **The selected cards' connections can be removed in one step.**
- [new] **`Same width` and `Same height`** size the selection to the card you opened
  the menu on.
- [new] **Duplicate, copy and cut bring what goes with a card:** stuck notes, a
  fence's contents, and the lines between them.
- [new] **The viewer steps to the previous and next item** with the arrow keys, two
  buttons or a swipe.

### Messages
- [new] **A message that asks for something carries the button for it,** such as
  `Reload` or `Export`.
- [new] **The import summary names the files that failed.**

### Files and saving
- [new] **`Replace file…` swaps the file a card holds** and keeps its place, width,
  tags and lines.
- [new] **A card whose file is missing says so,** and mends itself when you drop the
  file back in.
- [new] **`Save image` and `Save PDF` can take only the selection,** or one fence.
- [fix] **A full web shelf asks before it deletes a board to make room.**
- [fix] **A `Not saved - Export` button shows** when the browser stops storing the
  board.
- [fix] **Cloud sync carries on after an offline spell.**

### Around the app
- [new] **Media keys, a headset and the lock screen control the board's music.**
- [new] **A YouTube link keeps its timestamp,** and `music.youtube.com` links play.
- [new] **The browser tab carries the board's name.**
- [fix] **The phone's Back button closes the open menu or dialog first** in the
  browser and the installed web app.

## Paperwork
commits: 552
date: 30 September 2026

- **Maintenance:** nothing a reader would see. The save script gained two
  quicker modes.

## In Motion
commits: 540 - 551
date: 24 September 2026

- **Things move from where they start,** and hold still when you ask for less
  motion.
- [new] **A picture opened from a card flies out of the card.**
  ![A photo of cliffs on its way from its card to the viewer](patch-551-flight.avif)
- [new] **`Rearrange` slides the cards to their new places.**
- [new] **The Timeline slides in and out.**
- [fix] **Reduced motion now reaches every animation.**
- [fix] **Zoom steps pressed during a zoom add up.**
- [fix] **A submenu stays open while the pointer crosses the rows above it.**
- [fix] **A finger passing over a card no longer lifts it.**

## No Dead Weight
commits: 487 - 539
date: 23 September 2026

A board file stops growing on every save, and a phone keeps up with a zoom. The
text editor fits a phone.

- [fix] **Saving a board opened from its file no longer writes its pictures
  twice.** A save that grew a 388 MB board to 653 MB now adds 53 KB.
- [faster] **A zoom in on a phone runs at three times the frame rate:** 56
  frames a second where it was 17.
- [fix] **A long pan no longer fills the phone's memory.**
- [new] **On a phone, the text editor's tools sit in two rows at the top,** clear
  of the keyboard.
  ![The text editor on a phone, with its tools in two rows at the top](patch-539-editor.avif)
- [new] **A sticky that grew into a document turns back into a sticky** if you
  cut the text down to fit before closing the editor.

more:

### On a phone
- [faster] **A board opens faster at `Full` and `Balanced`.** Decoding 70
  photographs took 4.2 seconds, and now takes half a second.
- [faster] **A zoom out through 25% no longer stutters,** and one near 35% no
  longer stalls.
- [faster] **A pan or a card drag starts without a hitch.**
- [fix] **Cards no longer vanish as you zoom out from far in.**

### The text editor
- [new] **The page rises in as the editor opens,** and drops away as it closes.
- [new] **A narrow window folds the ribbon** rather than scrolling it.
- [new] **A document may be untitled.** Clear its name on the sheet.
- [fix] **A long sticky scrolls inside the composer.**

### Around the app
- **A board saved now opens in an older copy of the app** with its history marked
  out of date. The board itself opens whole.
- [new] **The version at the foot of the sidebar links to these notes,** beside
  a new `Privacy` link.
- [new] **Archive and folder cards are drawn as folders.**
  ![An archive card shaped like a folder, with an Unzip button](patch-539-archive.avif)
- [fix] **A board's history no longer leaves dead copies in its file.**
- [fix] **A board pulled from the cloud keeps its look, settings and history.**
- [fix] **Signing in to Drive on the web finishes.**
- [fix] **The app starts offline again.**
- [fix] **A paste with a dialog open no longer lands on the board behind.**
- [fix] **Over a hundred smaller repairs,** most of them for broken files in
  unusual formats.

## The Blank Page
commits: 465 - 486
date: 22 September 2026

mbrd writes documents now. Text files open in a word processor of their own, and
screenplays have their own page.

- [new] **`Edit` opens a `.md`, `.txt` or `.fountain` in the text editor,** with
  styles, lists, find and replace, an outline and a word count.
  ![A packing list open in the text editor](patch-486-editor.avif)
- [new] **A sticky typed past 120 characters becomes a `.md` document** and
  opens in the editor as you type.
- [new] **_Vomit Mode_ keeps you writing forward.** For 5 to 60 minutes,
  everything before the word you are typing is locked.
  ![The times to choose from in Vomit Mode](patch-486-vomit.avif)
- [new] **A `.fountain` screenplay opens on the standard page** in Courier. Scene
  headings and dialogue are set as you type.
  ![A screenplay called The Lighthouse on its page](patch-486-screenplay.avif)

more:

- [new] **A name changed at the head of the sheet** renames the card.
- [new] **The editor has its own right-click menu.** Shift and right-click gives
  the browser's, with its spelling suggestions.
- [new] **`ASCII art` in the editor** keeps lines at their length when you read
  the document.
- [new] **A link to mbrd shows a new preview picture** in chat apps, WhatsApp
  included.
- [fix] **A mouse wheel on Linux zooms again.** `Mouse wheel` gains
  `Always zooms, touchpad too`.
- **Credit where it is due:** Vomit Mode is after vomitdraft.com.

## Print Ready
commits: 439 - 464
date: 21 September 2026

An exported picture is sharp enough to print. A sticky styles its words one at a
time, and the composer shows the note exactly as it will land.

- [new] **`Save image` and `Save PDF` ask first.** Set the detail, the margin and
  what goes in, with a preview that redraws as you change them.
  ![The Save image window, with the detail, the margin and a preview](patch-464-export.avif)
- [new] **An export is drawn at 300 ppi by default,** so an A4 sheet comes out
  2480 x 3508.
- [new] **A sticky styles its words, not its lines.** Title, font and highlight
  apply to what you select, or to what you type next.
  ![One word of a sticky picked, and the colours to highlight it with](patch-464-note.avif)
- [fix] **The Android app saves its board files again.** A save failed on every
  board from 0.0.404 on.

more:

### Exporting
- [fix] **An export carries the board's own paper texture and shadows.**
- [fix] **The title card exports with its name on it.**

### Sticky notes
- [new] **The composer shows the note exactly as it lands on the board,**
  magnified.
- [new] **A sticky holds 120 characters.** A longer one becomes a `.md` file when
  you close the editor.
- [fix] **Select all and then paste in a sticky keeps the paste.**
- [fix] **Switching to another window no longer closes the note you are
  writing.**

### Around the app
- [fix] **`Check for updates` on the phone always answers.**
- [fix] **A selection's corner marks stay visible past about 160% zoom.**

## From the Camera
commits: 415 - 438
date: 20 September 2026

A photograph draws on the board whatever the camera saved it as. iPhone HEICs
and camera RAWs become pictures as they land.

- [new] **A `.heic` or `.heif` from an iPhone arrives as the picture,** in every
  browser.
- [new] **A camera RAW with no preview inside is developed as it arrives,** so a
  night shot saved as a `.dng` is no longer a grey card.
- [new] **The file you dropped is kept beside the picture,** untouched. Only
  `Optimize` throws it away.

more:

- [new] **`What this board weighs` says where every file is held:** on the board,
  in the drawer or in the history.
  ![The list of the heaviest files on a board](patch-438-weight.avif)
- [faster] **`Optimize` shrinks a HEIC,** often the largest file on a board made
  on a phone.
- [fix] **`Edit picture` opens a HEIC or a RAW from an older board.**
- [fix] **`Play` keeps the board in frame as it replays.**
- [fix] **Saving a board in Samsung Internet no longer leaves an empty file.**
- **Maintenance:** a release carries Windows and Android. A macOS or Linux copy
  waits for the next full release.

## Steady Hands
commits: 413 - 414
date: 19 September 2026

- **A board on a phone stopped flickering.**
- [new] **The title card, once thrown away, comes back from the Drawer's
  `Special` shelf.**
  ![The title card on the Drawer's Special shelf](patch-414-special.avif)
- [faster] **A pinch costs about half of what it did,** so the board keeps up
  with your fingers.
- [fix] **Cards no longer disappear while the board is zoomed out.**
- [fix] **`Light` no longer reloads the board as you pan.**
- [fix] **The waiting strip no longer covers panels and menus** during an import.

## The Other Button
commits: 409 - 412
date: 18 September 2026

- **A right-click works on the Timeline, the player and the toolbar now.**
- [new] **Right-click a step on the Timeline** to go there, change its rule, name
  it or delete it.
  ![The menu of a step on the Timeline](patch-412-step.avif)
- [new] **`Delete N steps after this point`** in the gear clears the history in
  front of the marker. The board stays as it is.
- [new] **Right-click the player** for its buttons as rows, and a mute.
  ![The menu of the player, over its bar](patch-412-player.avif)
- [new] **Right-click a tool in the toolbar** to open its flyout at once.
- [fix] **A joining line no longer lies along the card it leaves.**

## Indoor Work
commits: 406 - 408
date: 17 September 2026

- **Nothing a reader would notice** - a day of work inside the app.

## Files and Light
commits: 404 - 405
date: 16 September 2026

- **On the phone every board became a file, and `Light` became light.**
- [new] **The Android app keeps each board as a file in the board folder,** and
  saves to it seconds after an edit.
  ![Three phones: a board as the Feed, the same board as the canvas, and the board list](patch-405-phone.avif)
- [new] **`Delete` on Android moves a board to a bin** that keeps it thirty days.
- [faster] **A large board opens and saves on a phone that could not hold it
  before.**
- [faster] **`Light` is lighter on a phone.** The paper texture goes, and a
  photograph you zoom right into draws at once.
- [faster] **A pan is smoother on a phone.**
- [fix] **An update is offered in a note with its own button,** as well as in the
  Board tab.

## Past the Edge
commits: 403
date: 15 September 2026

A drag that reaches the edge of the window carries the board with it, and a fence
has a menu of its own.

- [new] **Drag a card to the edge of the window and the board pans under it,** so
  you can carry it past what the window shows.
- [new] **A right-click inside a fence opens the fence's own menu.**
  ![The menu of a fence called Shore](patch-403-fence-menu.avif)
- [new] **The toolbar glides between its sizes** as a panel opens or the window
  narrows.

more:

- [new] **The resize grips go at 15% zoom.** From there down a card can be
  carried but not sized.
- [new] **`Get the app` opens the latest release** in a new tab. The old download
  page is gone.
- [fix] **With animations off, nothing strobes.**
- [fix] **Card shadows reach the Feed at `Balanced`.**
- [fix] **A slider on a phone shows its name and value as you drag.**
- [fix] **Photographs stopped blinking at `Light` while you zoom.**
- [fix] **Cards in the drawer no longer pop in and out as you scroll.**

## Unpacked
commits: 318 - 402
date: 14 September 2026

An archive drops in as one card you can open, and the Timeline is a bar along
the foot of the window. The desktop and Android apps update themselves.

- [new] **A ZIP, TAR, 7z, RAR or `.gz` arrives as one card with an `Unzip`
  button.** A press puts what was inside on the board.
  ![A card for Last summer.zip with an Unzip button](patch-402-archive.avif)
- [new] **The Timeline is a bar along the foot of the window.** Drag its playhead
  through the steps, and the board follows.
  ![The Timeline along the foot of the window, with a mark for each step](patch-402-timeline.avif)
- [new] **A fence can wear one of the four note colours,** and roll up to its name
  bar with the cards hidden inside.
  ![Two fences on a board, one blue and one grey-green](patch-402-fences.avif)
- [new] **Cards on the Feed can be selected.** Click with Ctrl, Shift or Cmd, or
  long press on a phone for `Select multiple`.
- [new] **An `Update` button on the title bar** installs the new version and
  restarts. A macOS or portable copy opens the download page instead.

more:

### Timeline and tour
- [new] **The Timeline starts on at a desk and off on a phone.** `Show timeline`
  in the Board tab brings it back.
- [new] **While `Play` runs, the board is there to watch.** Only `Pause` stops it.
- [new] **`Delete timeline` in the gear** clears the whole history after asking.
  The board itself does not change.
- [new] **A clip or song alone in a tour stop plays by itself,** and the board's
  music pauses while you tour.
- [fix] **Going back in the Timeline keeps the board's title and settings.**

### Cards and fences
- [new] **A folder inside a folder you drag in** lands as one card, not a flood of
  loose files.
- [new] **`Demosaic` develops a camera RAW from its sensor,** where the card had
  shown only a small preview.
- [new] **A Word file with no picture of itself shows its first page.**
- [new] **The style tile shows eight named swatches.** Click one to copy its hex
  code.
- [new] **A photo or video set to `Fit` takes the shape of its picture.**
- [new] **A sticky offers `Low opacity`** where it offered `No card`.
- [new] **`Tilt cards` on the Look tab,** switched off, stands every card square.
- [new] **A new fence anchors itself** ten seconds after you last move it. Press
  the anchor badge to let it go.
- [new] **Holding Ctrl while you scroll moves the board up and down,** as Shift
  moves it across.
- [fix] **`Picture sharpness` works again above `Soft`.**
- [fix] **Connection lines hold still while you carry a card.**
- [fix] **`New` while typing in a note clears the old board's cards.**

### Sidebar and toolbar
- [new] **The Board tab was sorted.** `Save As` and `Export` are under `More`, and
  the tour, the Timeline and `Board contents` under `Other`.
- [new] **Opening the sidebar moves the board over,** so what you were looking at
  stays in sight.
- [fix] **The interface sounds start switched off,** and everybody was set back to
  off once.

### The Feed
- [new] **Every Feed tile looks like its card on the board,** and a video plays in
  its tile with a tap.
- [new] **Notes stuck on a card ride its tile.** Press the small sticky in the
  corner to open them.
- [new] **A fence's name heads its own cards.**

### Sharing and the apps
- [new] **`Shared links` lists every board you have shared,** each with
  `Copy link` and `Stop sharing`.
- [new] **A heavy board can be shared as a lighter viewing copy,** with smaller
  photographs and a still for each clip.
- [new] **The Android app offers its update at the top of the sidebar.**
- [new] **An unsaved board shows a `*`** on the title bar.
- [new] **A `.deb` for Debian and Ubuntu,** so a board opens on a double-click.
- [faster] **A desktop save writes only what changed,** and a crash during one
  leaves the last good save readable.
- [fix] **The desktop app no longer crashes on its first start after an update.**
- [fix] **The apps hide the Google Drive rows** until signing in works there.
- [fix] **A board saved by a newer mbrd keeps what this one does not know.**
- **Credit where it is due:** libarchive.js opens 7z and RAR, and LibRaw develops
  a camera RAW.

## Pocket Size
commits: 304 - 317
date: 13 September 2026

- **mbrd is an Android app now,** the same board as the website and the desktop.
  ![Three phones: a board as the Feed, the same board as the canvas, and the sidebar](patch-317-phone.avif)
- [new] **mbrd installs on Android 7 and later,** as an `.apk` from `/download`,
  and installs its own updates.
- [new] **Your boards live in `Documents/mbrd` on the phone** and survive an
  uninstall. The app asks once; `Not now` keeps them inside it until the next
  start.
- [new] **Files open in mbrd from other apps on the phone,** through Open with or
  Share. Exports use the phone's own Save dialog.
- [new] **Back closes whatever is on top** on Android, then puts the app in the
  background with the board kept.
- [new] **Every desktop board is a file in `Documents/mbrd`,** saved as you work. Its
  cross in the board list moves the file to the bin.
- [fix] **`Cmd+Q` quits the macOS app.**

## Well Connected
commits: 297 - 303
date: 12 September 2026

- **The lines between cards were rebuilt,** and link cards say more about what they
  point at.
- [new] **Connection lines go around the cards in their way,** and several meeting
  one card fan out along its edge.
  ![Lines between cards that bend around the photos in their way](patch-303-lines.avif)
- [new] **Every photo keeps a lighter copy for the board to draw.** Zoom right in
  and the card shows the full original.
- [new] **Link cards say more:** the page's own title, the Steam game or the Reddit
  community, and the X logo.
- [new] **A link card's menu leads with `Edit` and `Copy link`,** and every link out
  of the app asks once first.
- [faster] **The Feed keeps up on a big board.**
- [fix] **The "Cannot join" mark is gone:** a line now reaches every card.
- [fix] **A pasted player link arrives the right size.**

## Live Links
commits: 295 - 296
date: 11 September 2026

- **A link card is more than a title and a favicon now.**
- [new] **A Spotify link plays on the board.** Paste a track, album or playlist
  and it becomes the real player.
- [new] **Every link card wears its site,** with the name across the card and the
  logo on it.
  ![Six link cards, each with the name and the logo of its site](patch-296-links.avif)

## Own Title Bar
commits: 293 - 294
date: 8 September 2026

- **The desktop window draws its own title bar,** in the app's type and colours,
  with the name of the open board.
  ![The Windows app, with the name of the board in its own title bar](patch-294-titlebar.avif)

## Quiet Bump
commits: 292
date: 7 September 2026

- **Nothing a reader would notice** - a version bump only.

## A Window of Its Own
commits: 273 - 291
date: 6 September 2026

- **mbrd is an app you can install now,** with a window of its own. The board in the
  browser is unchanged.
- [new] **mbrd installs on Windows, macOS and Linux** from `/download`. The page says
  what to do when your computer objects to an app that is not signed yet.
  ![The download page, with a button each for Windows, macOS and Linux](patch-291-download.avif)
- [new] **A `.mbrd` file opens by double-clicking it.**
- [new] **New versions arrive on their own and install when you quit.** A portable
  copy and an unsigned macOS build cannot replace themselves.
- [new] **Desktop boards are kept in a folder,** which no browser can clear to make
  room.
- [new] **`Optimize` does video on the desktop,** which it cannot do in a tab.
- [faster] **`Remove background` is close to instant on the desktop:** 13
  milliseconds against a couple of seconds in a browser, after the first time.
- [new] **`Add files` on the desktop offers every format mbrd knows,** from pictures
  and sound to 3D, archives and maps.

## Off This Machine
commits: 271 - 272
date: 2 September 2026

- **A board can be shared as a link, and kept in your own Google Drive.**
- [new] **`Share link` puts the board in your Drive** and copies a link anybody can
  open.
- [new] **`Keep this board` copies a board to your account and keeps it up to
  date.** `Open from cloud` opens it on another machine.
  ![The sidebar with the Connect Google Drive button](patch-272-drive.avif)
- **mbrd can reach only the files it put in your Drive itself.**

## Even Edges
commits: 266 - 270
date: 31 August 2026

- **A handful of small repairs.**
- [fix] **A Mobile board resists at its edges,** and settles back when you let go.
- [fix] **The tour's chips and the timeline's marks are one shape.**
  ![A board with five numbered stops and the bar of the tour under it](patch-270-tour.avif)

## Off Day
commits: 265
date: 28 August 2026

- **Nothing a reader would notice** - a version bump only.

## Odd Hours
commits: 264
date: 25 August 2026

- **Nothing a reader would notice** - a version bump only.

## Under the Hand
commits: 258 - 263
date: 22 August 2026

- **The app answers your touch:** every button responds to a press, and menus leave
  the way they came.
- [new] **The tour is built on the board.** Each card shows its number or a `+`, and
  a bar along the foot holds the order and the captions.
- [new] **Hover a card to follow its threads.** The cards they reach stay as they are,
  and everything else goes quiet.
  ![A note and the two photos joined to it, with the rest of the board faded](patch-263-threads.avif)
- [new] **`Remove background` finds the subject,** and the card stays cut out when you
  zoom out and in an exported picture.
- [new] **CAD files draw properly:** `.iges`, `.igs` and `.step`, with curved parts
  curved.
- [fix] **A connection goes around the cards between its ends.**
- [fix] **The connect tool puts itself down after a pair.** Shift keeps it up.

## The Long Way Round
commits: 253 - 257
date: 18 August 2026

- **A release with almost nothing new on it,** only speed and small repairs.
- [faster] **Word, PowerPoint and the older `.doc` and `.xls` files** find their
  preview sooner.
  ![A Word file, a PowerPoint file and a PDF, each with its picture](patch-257-documents.avif)
- [faster] **Saving, autosaving and emptying the bin cost less on a big board.**
- [fix] **The palette's photo count reads `Every photo` again** at its highest.
- [fix] **Sizes in feet and inches print like sizes in centimetres.**

## Face Up
commits: 242 - 252
date: 17 August 2026

- **Many cards that used to be blank show their own picture.**
- [new] **Documents and design files show the thumbnail they were saved with,** from
  Word, Excel and Keynote to Krita and Procreate.
- [new] **Programs, app packages, ebooks and comics** show their own icon or cover.
  ![A Word file, an ebook and a comic, each showing its cover](patch-252-covers.avif)
- [new] **Camera RAW and HEIC photos show a real image.**
- [new] **Clips a browser cannot play** still show their true length and shape, AVI,
  WMV, FLV and MPEG among them.
- [fix] **Video previews appear on Android phones and on Firefox.**
- [fix] **Photo-heavy boards no longer run older iPhones and iPads out of memory.**
- [fix] **Emptying the bin actually frees the space.**

## Fallow
commits: 235 - 241
date: 16 August 2026

- **Nothing a reader would notice** - version bumps only.

## Every Corner
commits: 206 - 234
date: 15 August 2026

Mostly repairs. The one new thing is a multi-select mode for a finger.

- [new] **Pick several cards with a finger.** In multi-select mode each tap adds a
  card, and nothing you do to the board underneath clears the selection.
  ![Three cards picked on a phone](patch-234-select.avif)
- [fix] **Deleting a saved board asks first,** and names it.
- [fix] **Reloading while a board is still opening** no longer blanks it.
- [fix] **PDF and `.ai` cards draw on the live site.**

more:

### Boards
- [fix] **A board that has lost one file can still be left.**
- [fix] **Two boards stashed at once are both kept.** The shelf holds twenty-four.
- [fix] **A board carrying its own colours keeps them.**
- [fix] **A save that fails says so.**

### Files and notes
- [fix] **A note keeps its alignment and markers** through an export and a re-import.
- [fix] **A handful of files that could stop the tab** cannot any more.

## Every Step
commits: 196 - 205
date: 14 August 2026

The Timeline arrived, and you can go back to any step of your board. Notes take a
highlighter, and pictures zoom.

- [new] **The Timeline, under System, keeps every change as a step you can go back
  to.** It is saved in the board file.
  ![The Timeline under a board, with a mark for each step](patch-205-timeline.avif)
- [new] **A picture opened from the board zooms and pans,** towards the point under
  the cursor.
- [new] **Draw over a line of a note with a marker,** in _four_ colours.
- [new] **A style tile shows the board's palette, its typefaces and a few of its
  pictures,** and follows the dial as you move it.
  ![A style tile with three photos, a row of colours and the name of the typeface](patch-205-tile.avif)

more:

### The Timeline
- [new] **Give a step a name,** and find it again months later.
- [new] **Change an align, a distribute or an arrange after the fact.** What you did
  since happens again on top.
- [new] **Fold steps older than thirty days** into the starting point. The board stays
  _unchanged_.
- [new] **Exporting asks whether to send the history too.** The answer offered is to
  leave it out.

### Pictures and files
- [new] **A crop reshapes the card it is in.**
- [new] **`Flip` and `Flop` in the darkroom** mirror a picture left to right or top to
  bottom.
- [new] **`What is in this board` names the ten heaviest files.** Press a row to go
  there.
- [new] **A cut-out picture can drop its card** and sit on the board as the shape
  alone.
- [new] **Something large is asked about before it comes in,** once for the whole
  drop.
- [new] **Rename a `.mbrd` to `.zip`** to find its pictures inside, named after their
  cards.

### Repairs
- [fix] **Hovering a card animates again.**
- [fix] **A note no longer sticks to the pointer after you change its face.**

## On the Record
commits: 177 - 195
date: 13 August 2026

- **The changelog is a page of the app,** reached from System and printed in the
  look you set for your board.
  ![The first patch notes page](patch-195-page.avif)
- [fix] **The menu button has a hover you can see again.**
- [fix] **Hovering works on a laptop that reports itself as a touchscreen.**

## The Viewer
commits: 131 - 176
date: 12 August 2026

Documents and PDFs open properly, and big. The phone and the desk each have a
layout of their own.

- [new] **Open one thing as big as the window will allow,** with the board waiting
  behind it.
- [new] **Documents open properly:** Word, OpenDocument, slides, spreadsheets, CSV,
  SVG and comic archives.
  ![A Word file open in the viewer](patch-176-word.avif)
- [new] **A PDF opens page by page,** so you can start a long one sooner.
  ![A PDF open in the viewer, on a page with a photo of a lake](patch-176-pdf.avif)
- [new] **Colour, Link and Stickers are behind a More button on the phone.**

more:

### Documents and the Feed
- [new] **Markdown is set as prose,** on the card and in the viewer.
- [new] **A document shows the picture it carries of itself,** if it has one.
- [new] **The Feed shows a text file's opening words,** and has a right-click menu.
- [fix] **The Feed is printed on paper again,** with hint cards on a new board.

### The board
- [new] **The Board tab was rebuilt,** with a View row at the top.
- [fix] **The note composer sits under the card it belongs to.**
- [fix] **The sticker drawer shuts once you drag a shape out.**
- [fix] **The app tells you when something goes wrong,** in words.

## Threads and Shapes
commits: 129 - 130
date: 11 August 2026

- **Connections, stickers and windows** came to the board.
- [new] **Draw a connection between two cards,** and edit it from the small chip on
  the line.
  ![A line between a note and a photo, with its small chip](patch-132-join.avif)
- [new] **Stickers:** shapes to drag onto the board and tint from its palette.
  ![The sticker drawer open beside a board](patch-132-stickers.avif)
- [new] **Windows you can move and leave open:** the sticker drawer and the Playlist.
- [new] **Hover a tool that has options** and they open beside it.

## Feed and Playlist
commits: 126 - 128
date: 10 August 2026

- **You can scroll a board, play it, and have more than one.**
- [new] **The Feed** shows a board as one scrolling column.
  ![A board as one scrolling column](patch-128-feed.avif)
- [new] **The Playlist** plays every piece of audio on a board.
  ![The Playlist window with one song](patch-128-playlist.avif)
- [new] **More than one board,** in a switcher with a picture of each.
- [new] **Save a picture of the board, or a PDF of it.**
- [new] **Share the board as a file,** on a phone that has a share sheet.
- [new] **A PDF dropped on the board shows its first page.**

## Slow Morning
commits: 124 - 125
date: 6 August 2026

- **Nothing a reader would notice** - version bumps only.

## Still Air
commits: 123
date: 5 August 2026

- **Nothing a reader would notice** - a version bump only.

## Regions
commits: 119 - 122
date: 4 August 2026

- **mbrd is on the web at an address,** and boards have fences.
  ![Two fences on a board, called Shore and Colours](patch-122-fences.avif)
- [new] **Fences** are named regions of the board, and the things inside move with
  them. At the softer end of the look they are cork boards.
  ![A fence at Softish, with photos on it like prints](patch-122-cork.avif)
- [new] **A colour picker,** to choose a pigment by eye.
- [new] **The whole app has one set of drawn icons.**
- [new] **Pictures deleted a week ago** stop taking up room in the browser.
- [fix] **Dropping a folder of more than five hundred files now says so.**

## Housekeeping
commits: 113 - 118
date: 3 August 2026

- **A quiet day of repairs behind the scenes.**

## Grain and Credit
commits: 108 - 112
date: 2 August 2026

- **The paper got its tooth:** a real 300gsm grain that moves with the board.
- [new] **The toolbar,** in the shape it still has.
- [new] **A now-playing bar** for whatever the board is playing.
  ![A song playing, with its bar at the foot of the board](patch-112-playing.avif)
- [new] **Threads go around the cards they pass.**
- [new] **A second typeface, Playfair,** for the softer end of the dial.
- [new] **A credits sheet** for the two people who made this.
  ![The credits, with valjdakosta and Omar Žunić](patch-112-credits.avif)

## Held Breath
commits: 106 - 107
date: 1 August 2026

- **Nothing a reader would notice** - version bumps only.

## Solid Ground
commits: 91 - 105
date: 31 July 2026

- **A release about staying smooth and not losing anything.**
- [faster] **Saving and reopening a board full of photographs is much quicker.**
  ![A board of twenty-three photographs](patch-105-photos.avif)
- [faster] **Exporting a board takes less memory.**
- [fix] **A board with an unresolved conflict no longer saves** over the good copy.
- [fix] **A picture from a closed board stays off the next one.**

## By the Beat
commits: 76 - 90
date: 30 July 2026

- **A day about speed,** worked on against measurements rather than impressions.
- [faster] **Panning and zooming a large board** now costs only what is on the
  screen.
- [new] **A redrawn app icon:** three cards on the grid.
  ![The app icon: three cards on a grid](patch-90-icon.avif)
- [new] **Cards animate out when they leave.**

## Light Load
commits: 66 - 75
date: 29 July 2026

- **A lighter board on a phone,** with less drawn and less loaded until you need it.
- [faster] **Photographs load at a sensible size,** and card shadows go when you zoom
  out.
- [faster] **A video does not load until it is first played** on a touch device.
- [new] **The Mobile foot collapses into one flush row.**
  ![The buttons at the foot of a phone, in one row](patch-75-foot.avif)

## Low Tide
commits: 61 - 65
date: 28 July 2026

- **Nothing a reader would notice** - version bumps only.

## Hardening
commits: 52 - 60
date: 27 July 2026

- **A malformed or hostile file is refused** rather than trusted.
- [new] **There is a limit to what one drop may bring in,** so a folder dropped by
  accident is refused with a sentence.
- [new] **Sticky notes were rebuilt,** from how they size themselves to how they
  handle text too long for the card.
  ![Three sticky notes in three colours](patch-60-notes.avif)
- [fix] **Gestures snap to the board's real grid** at any zoom.

## Pigment and Paper
commits: 48 - 51
date: 26 July 2026

- **The palette is read off your own pictures:** the board takes its sheet, ink and
  accent from the photographs on it.
  ![Three boards that took red, green and blue from their photos](patch-51-palette.avif)
- [new] **`Optimize`** trims a board down to what it actually needs.
- [new] **Real size:** drag a paper outline to scale to see how big something is, in
  millimetres or inches.
- [new] **mbrd is installable properly,** with icons that fit a phone.
- [new] **A zoom pill and a scale bar** at the edge of the board.
- [new] **The furniture steps back when you leave the board alone,** and returns when
  you touch anything.

## Taking Shape
commits: 19 - 47
date: 25 July 2026

- **Pictures, 3D models and a board you can hold in one hand.**
- [new] **A picture on any card, and album art to fill a music card.**
- [new] **3D models on the board.**
  ![A board with three 3D models between the photos](patch-47-models.avif)
- [new] **A YouTube link becomes a player,** if you ask it to.
- [new] **A live font switcher,** so you see each typeface as you choose it.
- [new] **Find on the board with `Ctrl+K`.**
  ![Find open over a board, with four matches](patch-47-find.avif)

## First Light
commits: 0 - 18
date: 24 July 2026

- **mbrd arrived:** an endless board in a browser tab, with no account, no server
  and nothing uploaded.
  ![The very first commit: photos, two notes and a song on a dotted board](patch-1-first.avif)
- [new] **The whimsy axis,** one dial that takes the whole interface from scrapbook
  to spec sheet.
  ![The same board at Softish, the middle and Harsh](patch-18-whimsy.avif)
- [new] **Notes, links and audio cards,** with album art on a music card and Markdown
  in a note. Drag links in from another tab.
- [new] **A web of threads between items.**
  ![Photos, notes and a song joined by threads, at the end of the first day](patch-18-board.avif)
- [new] **Save keeps the board in this browser,** and Export writes a file.
- [new] **A bin,** and renaming a card in place.

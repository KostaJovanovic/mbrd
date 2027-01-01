# Multiplayer boards, hosted by the owner's machine

**Status: built, not online.** All ten stages were built and tested on 2026-12-30: `web/assets/js/live/`,
`ui/live-*.ts`, `ui/talk.ts`, `ui/comments.ts`, `ui/editor/together.ts`, `introducer/`. The introducer is not
online, so hosting shows only at `localhost` (`INTRODUCER` in `live/meet.ts` is empty): run
`node tools/meet-server.mjs` and open http://localhost:6290/, on a phone after
`adb reverse tcp:6290 tcp:6290`. The work is on the branch `multiplayer`, in the folder
`J:\Projekti\mbrd-multiplayer`. Decided with the maintainer on 2026-12-30.

**What differs from the plan below**
- The code gives the link to edit, not the one to look.
- The website opens first, and its name box has Open in the app (`mbrd://join/<room>.<key>`), on Windows and
  Android. A browser does not say whether the app is there, so the question stays up. The Windows installer
  registers the link; a portable copy does not, and takes the code.
- Comment in the right-click menu, the switch, the list and the chat were built without being shown first.
- Moving cards to another board has no Undo while hosting, for the owner and guests alike.
- A sticky opened as a document stays one while the board is hosted, even if it would fit a sticky again.
- On a phone in a document, others see each word when the keyboard has finished it, not each letter.

**Not tested:** Safari, macOS and Linux, and an installed copy opened by the link on Windows (the running app was
handed the link directly).

Several people on one board at once, with named cursors, everybody able to do everything.
The owner's machine is the host: it keeps the board and its files, and its copy is the only
truth. Guests connect straight to it (WebRTC, the browsers' own peer-to-peer link).

## Decided

- 3 or 4 people at first. Nothing in the design may stop more later.
- No board and no file on the maintainer's Cloudflare. No Google Drive in this version.
- One small program on Cloudflare introduces the browsers to each other, and that is all.
- Joining is a click on the link and one pop-up asking for a name. No account.
- The owner lets each person in, as in Google Meet. The link alone opens nothing.
- The owner may do anything. Every card is quietly tagged with who added it, and only that
  person or the owner deletes it for good.
- People may lock their own cards. Undo and earlier versions cover other damage.
- A guest's file over 50 MB waits until the owner allows or denies it, in the card at the top right.
- Several people type in one text at once, as in Google Docs.
- A guest may Save, Export, Share and Duplicate, which makes a board of their own. Otherwise
  nothing stays with them after leaving.
- A guest may also rename the board and change its background and look, for everybody.
- There are two links: one to edit, one only to look.
- Everybody can go into the boards inside the board, each on their own.
- Chat and comments are in this version. Voice is for later.
- A person's own edit never waits for the network.

## What it feels like

**Owner:** starts hosting from Collaborate in the side menu and gets a link and a code. Collaborate
is a pop-up of its own, with everybody going round the title card. Over a person there are Go to,
Make viewer or Make editor, and Remove. Under them are the code, the links, New link, which ends the
old one, and Chat, which opens a panel at the right. One button at the top right, with how many are
here, opens the same pop-up. Who asks to come in is listed in it, or in a small card under the button
while it is closed, with Allow and Deny for each. The maintainer decided this on 2027-01-01
(`collaborate-orbit-2027-01-01/` has the mock-ups); the pictures below are older.

**Guest:** opens the link, types a name, waits in the same pop-up until the owner answers, and
sees the board. Cards come first, then small
pictures, then full files. If the host goes away the board stays on screen, cannot be edited,
and says it is waiting for the host. It picks up by itself when the host is back.

**How it looks**, approved by the maintainer on 2026-12-30 (made by
`multiplayer-2026-12-30/together-draw.mjs`): [Host in the menu](multiplayer-2026-12-30/together-host.webp),
[the board, with somebody asking to come in](multiplayer-2026-12-30/together-board.webp),
[the list of people](multiplayer-2026-12-30/together-people.webp),
[the guest's pop-up](multiplayer-2026-12-30/together-join.webp),
[all of it on a phone](multiplayer-2026-12-30/together-phone.webp).

- The top right has one button while hosting, and nothing before that: Collaborate in the side menu
  has Host this board and Join with a code.
- A mouse is an arrow with the name, at the angle of Posy's Cursor, which the maintainer uses: the
  left edge straight up and down, the right one at 45°. A finger is a ring with the name, only while it touches.
- What somebody has selected gets an outline in their colour.
- The pop-up is in the app's own look: before Allow the guest sees nothing of the board, not even
  its name.

**The link belongs to the board.** It works every time the owner hosts that board, until
New link. Its secret stays on the owner's machine and never goes in the `.mbrd` file, or anybody
given the file could host in the owner's name. Hosting starts only when the owner presses Host,
never by itself when the board is opened. Somebody who opens the link before that waits.

**The code is a short way to the same link**, for the apps, where no link can be opened from an
address bar (decided and built on 2026-12-30). Eight letters and numbers (`K7QM-4TXB`), new each time
Host is pressed or a new link is made, dead when hosting stops. The app turns it into a room and a key
of its own (PBKDF2, 600,000 rounds, so that whoever runs the introducer cannot try every code), asks
there, and the owner's machine answers with the link to look, sealed. From there it is an ordinary
join: the name, and the owner's Allow. Somebody who used a code holds the link after that.

**Limits to accept**
- The board is open to others only while it is the one open on the owner's machine. Opening
  another board, closing mbrd or a sleeping PC pauses it.
- A phone can host, and is told that locking it or leaving mbrd pauses the board for everybody.
- Anybody let in can take the whole board away with them.
- The owner's upload speed is everybody's download speed.
- The owner and each guest can see each other's IP address. Guests do not see one another's,
  because they connect only to the host.
- Some networks block direct connections. That guest is told so. See "Blocked networks".

## How it works

### Meeting

The link is `https://mbrd.app/#join=<room>.<key>`. The part after `#` is never sent to a
server. `key` encrypts the introductions, so the introducer cannot read or change them.

`introducer/` is a Worker of its own with one Durable Object (a small server that Cloudflare
starts per room). It is separate from the site's Worker, so a fault in it cannot take the site
down. It stores nothing and knows only that a room exists. The host proves the room is its
own: `room` is the hash of a secret only the host has. An idle room sleeps, so waiting for
guests costs nothing. STUN, which tells a browser its own outside address, is
`stun.cloudflare.com`, free.

**Two connections are tried at once, and the first to open is kept.** On some networks it matters
which side knocks first (sends the first packet), and nobody can know which. So in one of them the
host waits 600 ms, and in the other the guest does. See the test between two networks below.

**Asking to come in.** The guest's name and id go to the host through the introducer, encrypted
with `key`. The two computers connect only after Allow, so somebody who merely found the link
gets nothing of the board and not the owner's IP address either. Several people asking at once
are rows of one list, and the host limits how often one browser may ask. The name is whatever the
guest typed: it proves nothing.

Somebody let in once comes back without asking, on the same link, so a dropped connection does
not call the owner again. After Remove they have to ask again. New link shuts out
everybody who is not on the board then: those who are get the new link over the line they have, and stay.
Somebody let in to look is asked about again when they come to edit. Of two pages of one guest the newer
stays, and the older one says so and stops.

**The link to look.** Both links name the same room, each with a `key` of its own, so the host
knows which one somebody came by, and nobody can turn one into the other. The request says which:
"Ana wants to look". The host refuses every change to the board from such a guest, chat and
comments aside, whatever their copy of the app says, and their screen has no tools for editing. The owner still lets each one in. New link
replaces one of the two and leaves the other.

**Different versions.** The desktop and phone apps can be older than the website. The first
message each way carries a number for the language the two copies speak, raised only when the
messages change, so most updates break nothing. If the numbers differ, nobody joins, and whoever
is behind is told to update. It has to be there from the first version: an old copy cannot be
taught it later.

No PartyKit: the introducer is too small to need it.

### Three lanes

| lane | carries | if a message is lost |
| --- | --- | --- |
| edits | every change to the board and to texts | sent again, in order |
| cursors | cursors, selections, cards being dragged | skipped, a newer one is coming |
| files | pictures, video, sound | sent again |

Files get a connection of their own. On a shared one, a big video would hold up edits.

### Edits

The app already describes any change to a board as data: `Delta` in `timeline.ts`, made by
`diff()` between two `snapshot()`s. That is the message. So the roughly 80 functions in
`state.ts` that change a board stay as they are, and changes that make no undo step (a rename,
a setting) are caught too.

1. A guest's edit happens on their screen at once, and goes to the host with a number.
2. The host checks that it is allowed, lays it on its board and sends it to everybody, in one
   order.
3. A guest ignores a value from the host for a field that they changed themselves and the host
   has not answered yet. When it answers, everybody has the same value.
4. If the host refuses, it sends back how those cards really are.

Merging is per field: one person moves a card while another recolours it, and both stick. For
the same field, the last to reach the host wins.

**`layDelta()` cannot be used as it is.** It rebuilds every card and redraws the whole board,
which would stutter on each remote edit and pull a card out from under a hand holding it. It
needs a narrow version that touches only the cards named. A card somebody is dragging takes
the others' changes when it is let go. This is the largest single risk to "no lag".

**Not sent:** what each device works out for itself (`DERIVED` in `combine.ts`), except the
small pictures, which guests need from the host; where each person is looking; places in the
Feed, which each device packs for itself. Guests open in Canvas, on a phone too.

### Boards inside the board

Each person goes in and out alone, and nobody is pulled along. Cursors show only between people
on the same level, and the list of people says which board each one is in.

- Today only the level on screen is alive. The others are plain documents (`board-tree.ts`), and
  `state.ts` changes only the live one. So when Ana edits an inner board that the host is not
  looking at, the host has to lay her edit on that document instead. **This is the third risk**:
  the same rules and the same result, whether or not the board is on the host's screen.
- Every edit says which board it is for, from the first version of the messages.
- A guest gets an inner board when they open it, without its Timeline.
- A level the host enters or leaves is loaded whole (`enterBoard()`, `leaveBoard()`). Edits that
  arrive meanwhile wait and are laid on after.
- An inner board's title is also the name of its card one level up, and both change together.
- If somebody bins the card of a board that others are in, they stay on it and are told. It can
  be deleted for good only when they are out.

### Undo

Each person undoes only their own steps. The stack in `history.ts` cannot do it: some of its
steps put back whole lists, which would erase what others added since. While connected, undo
lays the reverse of the person's own delta, and skips any field somebody else has changed since.

On the host, guests' steps go into the Timeline under their names ("Ana: Move"). Travelling
the Timeline is off while hosting.

### Text

The one part where two people change the same thing at the same moment. **Yjs** (MIT) merges it,
for the texts only. The host opens each text, so there is one starting point. It is vendored
under `web/assets/vendor/yjs` and loaded when somebody hosts or joins: the app's own bundle
does not grow, and `npm test` still needs no install.

- **Notes** (`canvas/notes.ts`): a position in a note is already a character count with one
  per line break, which is how Yjs counts. Font, size, title and marker become formatting.
- **Documents** (`ui/editor/`): what is shared is the file's source text, so Markdown, plain
  text and screenplays all work the same way. A change from somebody else redraws only the
  blocks it touched, and the caret stays at its place. Harder than notes, so notes go first.
- Everybody sees letters as they are typed, on the card too, not only in an open editor.
- Carets carry names. Undo inside a text is Yjs's own, one's own typing only.
- A change that arrives while a phone keyboard or an accent is mid-letter waits for it to end.
- Cancel takes back one's own typing and leaves the others'.
- A note that outgrows its sheet becomes a document only when everybody has left it.

### Files

Files are named by the hash of their contents, so a guest can check that what arrived is right.

- **To guests:** small pictures first, the ones on screen before the rest. The full file comes
  when it is needed: zoomed in, opened or played. A video plays once it has all arrived.
- **From a guest:** the card shows on their own screen at once and goes to the others with its
  small picture, and the file follows.
- **Over 50 MB:** nobody else sees the card yet. The host gets "Ana wants to add holiday.mp4,
  320 MB" with Allow and Deny. Deny takes the card off the guest's board and says so. The host
  counts the bytes itself and does not trust the size it was told.
- That question is a row at the top of the list of people, as a request to join is.

### Chat and comments

Both are plain text, sent through the host like any edit, with limits on length and on how often.
Links in them are made with `createElement`, never `innerHTML`.

**Comments** are pinned to a card, or to a place on the board, with answers under them and
Resolve, which puts one away without deleting it. They are part of the board and are saved in the
file, so they are there next time, and the owner can use them alone too. A comment is deleted by
its writer or the owner. One pinned to a card moves with it, goes to the bin with it and comes
back with it.

**Chat** is one conversation for the whole room, whichever board each person is in. It is kept in
the host's memory only: somebody who joins late sees it from the start of the session, and it is
gone when hosting stops.

**Somebody on the link to look may chat, comment, answer and resolve**, and delete their own
comments. These are the only things the host takes from them.

**How comments look**, approved by the maintainer on 2026-12-30:
[on a computer](multiplayer-2026-12-30/comments-desktop.webp),
[on a phone](multiplayer-2026-12-30/comments-phone.webp).

- The marker is a 26px drop in the writer's colour, the same as their cursor, with the first
  letter of their name. It keeps its size at every zoom.
- The conversation opens beside it in a panel made as the menus are, in the board's own look: the
  card's name, Resolve (a tick) and close, then the messages, then the field to answer in. On a
  phone it sits at the foot of the screen.
- Not drawn yet, and shown before they are built: Comment in the right-click menu (press and hold
  on a phone), a switch that hides them all, and a list of them with the resolved ones.

### Who is who

The guest's browser keeps a random secret. Each host gets only a hash of it mixed with the
room, so one host cannot pass as a guest at another. A short hash of that and of
the owner's own secret goes on the card as `meta.by`: everybody reads it, and it must not help anybody
pose as that person. No `by` means the owner. The interface never shows it. Clearing the browser makes
somebody new, which was accepted: they ask to come in again.

All rules run on the host, so a changed copy of the app cannot get round them:

- `by` cannot be edited. A lock (`meta.lock`) is set and lifted only by the card's adder or the
  owner, and stops moving, editing and binning by anybody else. It is not the anchor
  (`meta.locked`), which only holds a card in place.
- Anybody may bin anybody's card, unless it is locked.
- **When somebody else bins your card**, a small (!) appears on your drawer icon (`#drawer-btn`)
  until you open the drawer. It also waits for you if you were away. In the drawer, a card binned
  by another person carries that person's name. Your own carry none.
- For that, the bin's entry keeps who binned it, the name they had then, and whether the card's
  adder has seen it. The host keeps all three, and no guest can set them.
- Emptying the bin removes only what that person may delete.
- The bin drops its oldest card past 150. A guest's delete must not trigger that, or it would
  delete somebody's card for good. The bin may run over while hosting.
- Everything that arrives goes through `normalizeBoard()`'s checks, with limits on size and on
  how often. It is a stranger's data: no `innerHTML`, as with any opened file.

### Keeping the host up

- **The website reloads itself when a new version is ready and it is hidden or left alone**
  (`ui/web-update.ts`). While hosting, its `busy()` has to answer yes, or minimising the window
  could throw everybody out.
- The screen is asked to stay awake, as voice notes already do (`navigator.wakeLock`). That does
  not stop somebody closing the lid.
- One window hosts a board. A second window with the same board is told it is already hosted.
- **The owner's Drive sync goes on.** What arrives from their other devices is laid on by
  `layCombined()`, and goes to the guests like any edit of the owner's. Taking the whole Drive
  copy instead replaces the board, so guests are sent the board again from the start.

### The guest's own boards are never touched

The guest's page is one more case of `notUsersBoard()`, beside the not-found board and the
bench. Every writer already asks it. As with those, the way out is a navigation, so the
guest's own board comes back exactly as it was.

### A guest's own copy

Save, Export, Share and Duplicate all make a separate board with a new id. Nothing done to it
reaches the owner's board, and Share gives a link to the copy, never the way into the room.

- The full files still missing are fetched from the host first, with progress. If the host has
  gone, the guest is told which pictures would be small ones, and chooses.
- `meta.by` and `meta.lock` are left out: in the copy, everything is the guest's.
- The bin and the Timeline are left out too, as a copy in Google Docs starts with no version
  history. The host never sends a guest its earlier versions at all.
- The boards inside come along, fetched first. Comments and chat do not.
- Somebody on the link to look can make a copy too.
- These are the only ways past `notUsersBoard()`, and they write the new board, never the
  guest's open one. Autosave stays off.

## Where the code goes

| what | where |
| --- | --- |
| messages, ordering, permissions: pure, tested in Node | `web/assets/js/live/` (new, below `ui/`) |
| connection and files | `live/` |
| cursors, name pop-up, list of people, chat, comments | `ui/` |
| an edit laid on a board that is not on screen | `live/`, on the documents in `board-tree.ts` |
| the narrow `layDelta()` | `timeline.ts` |
| the introducer | `introducer/`, with its own `wrangler.jsonc` |
| its address | `connect-src` in `web/_headers`, checked by `tests/csp.test.js` |

**`.mbrd` changes:** two optional card fields, `meta.by` and `meta.lock`, and on an entry in the
bin who put it there, their name and whether it was seen. Each board also gets an optional list
of comments. Older copies of the app ignore all of it, but one that saves such a board may drop
the comments: check that before stage 7. No change to the generated catalogue. The service worker
changes only if Yjs is to be cached for offline use, which it does not need.

## Order of work

Each stage ends with something the maintainer can try.

1. **Three risks, before anything else.** The narrow `layDelta()`, timed on the bench board; two
   Markdown editors sharing one text; and an edit laid on a board that is not on screen. If one
   fails, this plan changes.
2. **In the same room.** Introducer, the link to look, name pop-up, Allow and Deny, the version
   check, and reconnecting. The guest sees the board, with small pictures, and everybody's
   cursor. Only the owner can change anything. The link to edit comes with stage 3.
3. **Editing together.** Add, move, edit, draw and delete by everybody, with own undo.
4. **Files.** Full files both ways, the 50 MB question, and a guest's own copy.
5. **Rules.** Tags, locks, the (!) and the names in the drawer, deleting for good, Remove and
   New link.
6. **Boards inside the board.** Until then a guest cannot open one.
7. **Chat and comments.**
8. **Typing together in notes.**
9. **Typing together in documents.**
10. **The link opens in the apps**, on Windows and Android first.

Stage 5 comes before anybody outside is invited. Cursors, the pop-up, the list, the chat and the
comments are shown to the maintainer as pictures before they are built in.

`meet.mbrd.app` for the introducer has to wait until the domain has moved, no earlier than
2027-01-08 (`mbrd-app-domain-2026-12-29.md`). Until then everything runs against a local copy,
which is enough for stages 1 to 9 on this PC and network. Putting it online is the
maintainer's step.

## What the risk tests found

Run on 2026-12-30 on the maintainer's PC, in headless Edge and Node. The code is in
`multiplayer-2026-12-30/risk-tests/`: experiments to build from, not part of the app. They expect
Yjs in `J:\cache\temp\yjs`.

1. **A remote change without a stutter: passed.** On 489 cards, all in view, median time to lay
   one change:

   | change | `layDelta()` today | narrow |
   | --- | --- | --- |
   | move | 22.7 ms | 0.5 ms |
   | words of a note | 12.7 ms | 0.2 ms |
   | rename | 8.1 ms | 0.1 ms |
   | add a card | 7.6 ms | 1.6 ms (worst 3.8) |

   The narrow way gave exactly the edit's own board in 683 of 683 random edits, forwards and
   back. Making the message costs 1 ms.
2. **Two editors on one text: passed.** In 690 random sessions of two people (about 65,000 edits)
   the texts never differed, and every editor showed exactly the shared text. Two real editors,
   typed into at once with 20 and 60 ms of delay, kept every sentence whole: in different
   paragraphs, in one line, in a list, and on an empty line. What it takes:
   - Take the freshly read block for everything the file holds, and carry over only the empty
     paragraphs, which Markdown cannot hold. Keeping the old blocks changed spacing in 2.6% of
     changes.
   - Reading the whole file again for each change took 17 ms on 96 KB. **Fixed the same day**:
     `rereadMarkdown()` (`ui/editor/markdown.ts`) reads only the part round the change, and gives
     exactly what a whole read gives (`tests/editor-reread.test.js`, 12,000 random edits). A
     letter now takes about 1 ms on 96 KB and 2 ms on 193 KB, near the 200 KB the editor opens
     without asking. Nothing in the app calls it until stage 9. Screenplays and plain text are
     still read whole.
3. **An edit on a board that is not on screen: passed.** In 60 random sessions the stored board
   came out the same as if it had been edited on screen, with its history still usable, but for
   places in the Feed, which are not sent anyway. 3.6 ms on 489 cards. Changes to the look and the
   settings of an inner board were not tried.

**On the maintainer's Galaxy S10**, the same day, in "mbrd TEST" (`risk-tests/4-phone-*.mjs`, which
load the build over USB and leave the installed app alone):

- **One change on about 480 cards, 307 of them drawn:** move 4.4 ms (62 today), words of a note
  1 ms (40), add 6.7 ms (45, worst 12.4 against 67). Zoomed in on a card, a move is 2.5 ms (22).
  The 4 ms aimed for is missed a little for a move over the whole board, and by more for an add.
- **Dragging a card with a finger while three others are moved, 58 changes a second in all:** 0 to
  3 late frames of about 145, as with nobody else there (3 to 9). With `layDelta()` today, 33 to 35.
  After the last `layDelta()` round a screenshot showed the selection frame beside its card. The
  cause was not looked for; with the narrow lay it does not happen (next test).
- **Typing with the phone's real keyboard while the PC types in the same document:** same text on
  both and every phrase whole, in different paragraphs, in one line and in a list. One change
  took 1.4 ms (worst 3.8). A long file: 1.6 ms at 96 KB, 3.4 ms at 193 KB.
- That keyboard sent each letter finished, so a change arriving in the middle of a word being
  composed was not tried. The rule for it stands: what arrives is held back before it reaches the
  shared text, not only before it is drawn, or the finished word would undo it.

**A real connection between two networks**, the same day: the PC on the home network, the S10 on a
hotspot (`risk-tests/5-*.mjs`). The cable only passed the introductions and played the finger.

- **Who knocks first decides it.** Of 5 connections each: phone first 5 joined, PC first 0, both
  together 4. Joining took about 0.12 s from the second side's knock. The likely reason is that the
  phone's network moves it to another outside port when the PC's packet comes before its own.
  An earlier attempt failed although the phone probably knocked first; why is not known.
- **Both orders at once** joined 3 times of 3, in 0.9 to 1.2 s with the 600 ms wait in it. No relay.
- **There and back:** 45 ms in the middle, but 160 to 177 ms for the slowest few and 218 at worst.
- **Three cards moved from the PC 60 times a second:** all 1,178 changes came, in order. Taking one
  in took 1.1 ms (worst 33). Waits between them went over 50 ms 33 times in 10 seconds, up to
  207 ms, so **others' cards and cursors have to glide between the places that arrive**, or they
  are seen to stutter.
- **The phone's own drag at the same time:** 1 late frame of 401, 0 with nobody else moving. The
  card kept within 5 px of the finger and the selection frame exactly on the card. Both ended with
  the same places.
- **Typing in one document** over that connection: same text on both, every phrase whole.

**Not tried yet:** a change to the very card being dragged, Firefox, a keyboard that composes,
notes, undo, how the shared editor looks on a phone, other networks than these two, and a
connection that drops.

## How we know it works

- **Everybody ends up with the same board.** A test in Node with a host and five guests, random
  edits, and messages that are late, doubled and cut off. The same for texts.
- **Own edits:** on screen in the same frame, with the network made slow on purpose.
- **Others' edits:** one card's change costs under 4 ms on the bench board (489 cards) and
  never drops a frame of a drag. During a 500 MB transfer, edits still arrive on time.
- **Real screens:** two headless browsers through `tools/shot.mjs` at every stage, then the
  maintainer's phone, which they offered for testing: first on the home network, then on mobile
  data with this PC as the host, which is two different networks. The second needs the
  introducer online.
- **A minimised host** goes on answering. Browsers slow hidden pages down, so laying an edit
  must not wait for a drawn frame.

## Blocked networks

**One kind is solved without a relay** (2026-12-31, the S22 on another network): that network gave
the phone a new outside port for each place it talked to, one after another (4096, 4098, 4100), so
the PC's router dropped what came from it, and it never joined. Each side now also tries the 16
ports after the one it was told (`nearby()` in `live/link.ts`). It does not help where the ports
are random, or where both sides are on such a network.

Left out on purpose until it happens to somebody. The fix is TURN, a relay for the scrambled
traffic. Cloudflare sells one: $0.05 per GB, with 1,000 GB free by its FAQ, though another of
its pages ties the free use to a different product. Check that first. Nothing would be stored,
but board traffic would pass through Cloudflare. The maintainer decided on 2026-12-30 to leave it
for later.

## Not in this version

- Working on the shared board while the host is away, and bringing a guest's copy back into it.
- Google Drive and OneDrive.
- Voice.
- The relay for blocked networks.

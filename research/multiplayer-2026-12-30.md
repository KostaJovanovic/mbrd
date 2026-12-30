# Multiplayer boards, hosted by the owner's machine

**Status: open.** Nothing built yet. Decided with the maintainer on 2026-12-30.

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
- A guest's file over 50 MB waits until the owner allows or denies it in a toast.
- Several people type in one text at once, as in Google Docs.
- A guest keeps no copy after leaving.
- A person's own edit never waits for the network.

## What it feels like

**Owner:** starts hosting from the menu and gets a link. A small list shows who is here, with
Remove beside each name, and New link, which ends the old one. When somebody opens the link, a
toast says "Ana wants to join", with Allow and Deny.

**Guest:** opens the link, types a name, waits in the same pop-up until the owner answers, and
sees the board. Cards come first, then small
pictures, then full files. If the host goes away the board stays on screen, cannot be edited,
and says it is waiting for the host. It picks up by itself when the host is back.

**The link belongs to the board** (proposed). It works every time the owner hosts that board, until
New link. Its secret stays on the owner's machine and never goes in the `.mbrd` file, or anybody
given the file could host in the owner's name. Hosting starts only when the owner presses Host,
never by itself when the board is opened. Somebody who opens the link before that waits.

**Limits to accept**
- The board is open to others only while it is the one open on the owner's machine. Opening
  another board, closing mbrd or a sleeping PC pauses it.
- A phone can host, and is told that locking it or leaving mbrd pauses the board for everybody.
- A guest has no Save, Export, Share or Duplicate, but nobody can be stopped from taking a
  screenshot or copying words.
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

**Asking to come in.** The guest's name and id go to the host through the introducer, encrypted
with `key`. The two computers connect only after Allow, so somebody who merely found the link
gets nothing of the board and not the owner's IP address either. Several people asking at once
share one toast, and the host limits how often one browser may ask. The name is whatever the
guest typed: it proves nothing.

Somebody let in once comes back without asking, on the same link, so a dropped connection does
not call the owner again. After Remove they have to ask again. New link forgets everybody.
(Proposed, not yet confirmed by the maintainer.)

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
- `ToastAction` in `notify.ts` has room for one button. This needs two, and so does letting
  people in, which comes first.

### Who is who

The guest's browser keeps a random secret. Each host gets only a hash of it mixed with the
room, so one host cannot pass as a guest at another. A shorter hash goes on the card as
`meta.by`. No `by` means the owner. The interface never shows it. Clearing the browser makes
somebody new, which was accepted: they ask to come in again.

All rules run on the host, so a changed copy of the app cannot get round them:

- `by` cannot be edited. A lock (`meta.lock`) is set and lifted only by the card's adder or the
  owner, and stops moving, editing and binning by anybody else. It is not the anchor
  (`meta.locked`), which only holds a card in place.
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

## Where the code goes

| what | where |
| --- | --- |
| messages, ordering, permissions: pure, tested in Node | `web/assets/js/live/` (new, below `ui/`) |
| connection and files | `live/` |
| cursors, name pop-up, list of people | `ui/` |
| the narrow `layDelta()` | `timeline.ts` |
| the introducer | `introducer/`, with its own `wrangler.jsonc` |
| its address | `connect-src` in `web/_headers`, checked by `tests/csp.test.js` |

**`.mbrd` changes:** two optional card fields, `meta.by` and `meta.lock`. Older copies of the
app ignore them. No change to the generated catalogue. The service worker changes only if Yjs
is to be cached for offline use, which it does not need.

## Order of work

Each stage ends with something the maintainer can try.

1. **Two risks, before anything else.** The narrow `layDelta()`, timed on the bench board, and
   two Markdown editors sharing one text. If either fails, this plan changes.
2. **In the same room.** Introducer, link, name pop-up, Allow and Deny, the version check, and
   reconnecting. The guest sees the board, with small pictures, and everybody's cursor. Only the
   owner can change anything.
3. **Editing together.** Add, move, edit, draw and delete by everybody, with own undo.
4. **Files.** Full files both ways, and the 50 MB question.
5. **Rules.** Tags, locks, deleting for good, Remove and New link.
6. **Typing together in notes.**
7. **Typing together in documents.**
8. **The link opens in the apps**, on Windows and Android first.

Stage 5 comes before anybody outside is invited. Cursors, the pop-up and the list are shown to
the maintainer as pictures before they are built in.

`meet.mbrd.app` for the introducer has to wait until the domain has moved, no earlier than
2027-01-08 (`mbrd-app-domain-2026-12-29.md`). Until then everything runs against a local copy,
which is enough for stages 1 to 7 on this PC and network. Putting it online is the
maintainer's step.

## How we know it works

- **Everybody ends up with the same board.** A test in Node with a host and five guests, random
  edits, and messages that are late, doubled and cut off. The same for texts.
- **Own edits:** on screen in the same frame, with the network made slow on purpose.
- **Others' edits:** one card's change costs under 4 ms on the bench board (489 cards) and
  never drops a frame of a drag. During a 500 MB transfer, edits still arrive on time.
- **Real screens:** two headless browsers through `tools/shot.mjs` at every stage, then two
  real devices on two different networks. The second cannot be tested on this PC alone.
- **A minimised host** goes on answering. Browsers slow hidden pages down, so laying an edit
  must not wait for a drawn frame.

## Blocked networks

Left out on purpose until it happens to somebody. The fix is TURN, a relay for the scrambled
traffic. Cloudflare sells one: $0.05 per GB, with 1,000 GB free by its FAQ, though another of
its pages ties the free use to a different product. Check that first. Nothing would be stored,
but board traffic would pass through Cloudflare. The maintainer decided on 2026-12-30 to leave it
for later.

## Not in this version

- Working while the host is away, and a guest's own copy.
- Google Drive and OneDrive.
- A link that only lets people look. It was chosen early on and is not in this version.
- Opening a board inside a board, for guests.
- Voice, chat and comments.

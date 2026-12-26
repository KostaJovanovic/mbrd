# The sponsor TV: small, quiet ads on the board

**Status: done, 2026-12-26.** Designed, settled question by question, and built the
same day for 1.0. Clips, their Sound button and the "Sponsor" word on the screen
wait for the first clip and the first sponsor.

An old tube TV that sits on the board as a card and shows channels: our own
things, friends' things, and sponsors. It should help cover the costs, bring in
some side money and be fun to have around. It is not meant to be a living.

The words are in [`docs/glossary.md`](docs/glossary.md). Points marked
*(suggested)* were proposed and never objected to, but the maintainer did not
decide them. Everything else is decided.

## The TV

**D2 is the one**, without its handle and with a bigger screen: a grey
portable, one radio dial under the screen and one orange button. (The pictures here are
of the first drawing, with the handle.)

![D2 with its pop-up](sponsor-tv-2026-12-26/d2.webp)

The needle on the dial follows the channel, and the orange button and the word next
to it follow on and off. The other knobs and switches are only drawn. The dial
numbers only the channels there are. The channel's number is at the top right of the screen, where it covers the least.

## One TV, on every board

**There is one TV per device**, and it is on, off or removed everywhere at once.
When it is due, every board has it, empty ones too, on a phone as well.

- A board remembers only its **place**: where it stands and how big it is. Never
  what was on, or whether it was on. That is saved in the `.mbrd` file.
- With no place remembered, it stands just beside the cards, in free space at
  their right edge, never over one.
- In the Feed it is a tile in a random spot, picked again each time the board is
  opened *(when it is picked: suggested)*.
- Showing up never counts as a change to the board: no undo step, no "unsaved".
  An empty board with only a TV still counts as empty and keeps its hints
  *(suggested)*.
- It stays out of select all, tidying, exported pictures, counts, search,
  copying and joining lines *(suggested)*.

![On the board, on and off](sponsor-tv-2026-12-26/d2-board.webp)

## Clicking it

One click selects it, and a button slides out from under it: **Look at TV**. That
button and a double click both open the pop-up. Dragging works as on any card.

## Playing with it

In the pop-up everything on the set works (`ui/tv-play.ts`):

- The big dial and the strip tune it by dragging or the wheel, and left and right go from channel to channel,
  with static between the stations. It holds a station that is close by itself.
- Hidden between stations: a test card (1 and 2), tennis, played with the up and down
  arrows and by itself on a phone (3 and 4), and a fireplace (4 and 5). Between 2 and 3 there is only static.
- Sound shows a volume bar and makes no sound. Light sets the brightness.
- White buttons: black and white, wrong colours, a rolling picture. The first two
  together make a green screen. Orange is on and off.
- The picture bends under a finger on the glass and wobbles when let go.
- The card has the site's own preview picture on top (`<name>-head.webp`, its
  og:image; Horse Tinder's is its icon, widened) and a key for each channel, which
  changes at once through a blink of static. It only ever shows a sponsor: between
  the stations it stays on the last one.

## The channels

- It starts on a random channel. The channel changes, in order, after its clip has played four times.
- The count stops while the pop-up is open or the TV is out of view, and the
  channel never changes while the board is moving *(suggested)*.
- A paid channel will say "Sponsor" on the screen *(suggested)*.

**Each channel is a short silent ad, 8 to 10 seconds, round and round**, made in
the look of the site it is for: not a recording of the site. No Sound button
until the first one with sound. Light quality and reduced motion show a still.

1. https://valjdakosta.com: the site's own photos and their titles, in its
   normal blue; not a holiday's colours
2. https://link.valjdakosta.com
3. https://omarzunic.com, a friend's
4. https://analyser.valjdakosta.com
5. https://horsetinder.valjdakosta.com

Each picture is a screenshot of the site, and each text is the site's own words
about itself, shortened. mbrd has no channel, and there is no "Your ad here" yet.

When clips come: they are silent until somebody turns the sound on, play once
and hold the last frame, and show a still with reduced motion on.

## The pop-up

The TV itself, enlarged, on the left, and a card of the same height on the
right, the two centred together. On a phone the TV is on top and the rest is
below it, scrollable.

The card is about one channel at a time: the site's picture, its name, a short
text, a key for each channel, Visit and Turn off.

![On a phone](sponsor-tv-2026-12-26/d2-phone.webp)

## Turning it off

1. **Turn off** makes it dark. The card says "Back in a few days." It can be
   turned on again early.
2. The main button is then **Remove**, which takes it off every board.

- **Right-click menu:** no Delete until the TV is off.
- **Delete and Backspace** on the keyboard remove it at once, on or off.
- Undo brings a removed TV back *(suggested)*.

![Turned off](sponsor-tv-2026-12-26/d2-off.webp)

There is no permanent off switch: the waits are fair enough without one.

## When it comes back

The very first time: **on, after 25 minutes of active use**. Everybody starts at
zero, people who already use mbrd included.

After that it is counted in active use, not only in days. A baseline, to be
tweaked later, so these numbers belong together in one place in the code.

| Used since it was turned off or removed | Comes back |
| --- | --- |
| 2 hours or more | after **3 days**, or when the 2 hours are reached, if later |
| 1 to 2 hours | after **7 days** |
| less than 1 hour after 7 days | when **1 hour** is reached |

- So never twice in three days.
- Active use is time with the window in front and somebody having touched it
  lately *(suggested)*.
- It comes on when a board is opened, never in the middle of work
  *(suggested)*.
- It is dark while presenting *(suggested)*.

## Boards from somebody else

A board sent with a TV in it keeps the TV, standing where the sender put it. If
it is not due for the person opening it, it is **dark**, also when they removed
their own. Removing that one does not start the clock again *(suggested)*.

## Where the ads come from

Our own and friends' things first, then sponsors the maintainer picks. No
tracking. A tagged link lets a sponsor count the visits on their side.

**The channels ship inside the app for now**, so nothing new goes online and "no
server of ours" stays true. The apps get new channels only with an update. When a
paying sponsor needs more than that, they are fetched from mbrd's site, and the
privacy page and README change first.

**No ad network for now.** As looked up in December 2026: AdSense without
personalised ads still uses cookies, and is not allowed in desktop apps;
EthicalAds is by invitation and wants 50,000 page views a month; Carbon wants
10,000 a month.

## Where it is in the code

- `web/assets/js/tv.ts`: the channels, the clock with every number that decides
  when it comes back (`RETURN`), and putting it on a board.
- `canvas/tv.ts`: the drawing. `ui/tv.ts`: the box, the minute per channel and
  the count of active use. `css/tv.css`. `tests/tv.test.js`.
- A new channel is one entry in `CHANNELS` and a 640 x 480 clip
  (`.avif`) with a still of it (`.webp`) in `web/assets/img/tv/`. Its address also goes in `NOT_FETCHED` in
  `tests/csp.test.js`.
- The ads are pages in `sponsor-tv-2026-12-26/ads/`: open one in a browser to
  watch it, and `film.mjs` there films all five. The sites' own fonts and
  pictures are in `ads/site/`, which is not in git.
- It is four tiles wide and three high.
- How it tells a sent board from one of your own: the card is stamped with the
  time every time the board is saved. A TV saved after you removed yours came
  from somebody else (or from another device of yours), and stays, dark.
- The TV is left out of the Timeline, so going back in it never takes the TV
  away. Deleting it is still an ordinary undo.

## What building it touches

- **`.mbrd` format:** a new item `type`. An older build shows an unknown type as
  a plain named card and writes it back untouched (`docs/mbrd-format.md`), so it
  needs no version bump and no `requires`.
- **Privacy page** (`web/privacy.html`): the TV, and that the app counts minutes
  of use, on the device only.
- **Brand names stay out of the app.** D2 takes after Braun's TVs and radios. It
  copies no single product, and its name in the app should not mention them.
- The channels in the mockups are made up, apart from mbrd's own, and none of the
  made-up ones ships.

## All the TVs

`sponsor-tv-2026-12-26/tvs.html` has every one, clickable, D2 first. It opens on
its own from the disk. `tvs.js` holds the drawings, `template.html` the page and
the card, and `build.py` puts them together. There is one `.webp` picture of
each.

| | TV | |
| --- | --- | --- |
| **D2** | Braun, portable | **chosen** |
| A | black portable | liked |
| B | red space-age | its card was liked best, and all of them now use it |
| C | grey studio monitor | liked |
| D, D1 | Braun, first try and living room | |
| E | Teenage Engineering, first try | |
| E1 | Teenage Engineering, metal | rejected: looks exactly like their field recorder |
| E2 | Teenage Engineering, white | first drawing rejected as a caricature, then redrawn |
| E3 | Teenage Engineering, painted metal, orange and blue | |
| F | Nothing, first try | |
| F1, F2 | Nothing, white and black | first drawings rejected as caricatures, then redrawn |
| G | globe on a stand | |
| H | yellow and rubber | |

![All of them, on and off](sponsor-tv-2026-12-26/all.webp)

### Twelve after Braun, everything they made

Asked for on 26 December 2026, to replace D2, which then stayed. All are four
tiles by three and drawn from photos. `braun.js` holds the drawings, `braun.py`
makes `braun.html`, where a click changes the channel.

| | After | What it takes from it |
| --- | --- | --- |
| J1 | HF 1 television, 1958, Herbert Hirche | dished front, two rows of slots, one white key |
| J2 | FS 1000 television, 1967 | orange and red scales wired to the keys |
| J3 | portable television, a 1962 model by Dieter Rams | the door that folds open beside it |
| J4 | SK 4 radio and record player, 1956, Hans Gugelot and Rams | white metal between two elm boards |
| J5 | regie 510 receiver, 1972 | the lit dial; the orange key is the channel |
| J6 | ET 66 calculator, 1987, Rams and Dietrich Lubs | domed keys, the display shows the channel |
| J7 | HLD 4 hair dryer, 1970, Rams | bright plastic, black slots, one knob; also came in red and blue |
| J8 | phase 1 alarm clock, 1971 | red shell, the number flips |
| J9 | AB 1 alarm clock, 1987, Lubs | the yellow hand points at the channel |
| J10 | micron plus shaver, about 1980, Roland Ullmann | steel with rubber dots, a sliding key |
| J11 | HT 2 toaster, 1963, Reinhold Weiss | steel between black ends; the browning dial is the channel |
| J12 | KM 3 kitchen machine, 1957, Gerd Alfred Müller | arm, bowl and blue dial |

What their things share: pale or dark grey with one or two small spots of
colour that mean something (green for on, yellow for the hand that moves), one
typeface (Akzidenz-Grotesk), and slots in strict groups. The bright plastic
came around 1970. Sources: core77's four-part history of Braun design,
radiomuseum.org, braundesign.es, Museum Angewandte Kunst Frankfurt (J3 is its
BR-182). The years of J5 and J7 come from sellers' pages only, and sources
disagree on J10.

![Twelve after Braun](sponsor-tv-2026-12-26/braun.webp)

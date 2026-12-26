# The sponsor TV: small, quiet ads on the board

**Status: open.** Designed and drawn as mockups, nothing built yet.

An old tube TV that sits on the board as a card and shows channels: our own
things, friends' things, and sponsors. It should help cover the costs, bring in
some side money and be fun to have around. It is not meant to be a living.

Points marked *(suggested)* were proposed in the talk and never objected to, but
the maintainer did not decide them. Everything else is decided.

## The TV

**D2 is the one**, drawn as it is: a grey portable with a handle, a black
channel scale and one orange button.

![D2 with its pop-up](sponsor-tv-2026-12-26/d2.webp)

The channel scale follows the channel, and the orange button and the word next
to it follow on and off. The other knobs and switches are only drawn.

## Where it is

- A card on the board, and on empty boards. The same on a phone.
- It is saved in the `.mbrd` file: that it exists, where, and how big. Never
  which sponsor was on, or whether it was on.
- One per board; undo works on moving and removing it; it stays out of exported
  pictures, tidying and select all *(suggested)*.

![On the board, on and off](sponsor-tv-2026-12-26/d2-board.webp)

## The channels

- The channel changes every minute, videos and pictures alike.
- Everything is muted. Only a video the user unmutes makes a sound, so the
  interface itself still makes none.
- A video plays once (about 20 seconds) and holds its last frame *(suggested)*.
- The minute stops while the pop-up is open, the sound is on, the TV is out of
  view or the board is moving *(suggested)*.
- With reduced motion on, videos show a still *(suggested)*.
- A paid channel says "Sponsor" on the screen *(suggested)*.

## The pop-up

Clicking the TV opens it: the TV itself, enlarged, on the left, and a card of
the same height on the right, the two centred together. On a phone the TV is on
top and the rest is below it, scrollable.

The card is about one channel at a time: its number and kind, name, a short
text, arrows to the next and previous one, Visit, Sound and Turn off.

![On a phone](sponsor-tv-2026-12-26/d2-phone.webp)

## Turning it off

1. **Turn off** leaves the TV on the board, dark. The card says "Back in a few
   days." It can be turned on again early.
2. The main button is then **Remove from board**, which takes it away.

![Turned off](sponsor-tv-2026-12-26/d2-off.webp)

A permanent off switch goes in Settings *(suggested)*.

## When it comes back

Counted in time spent using the app, not only in days. A baseline, to be tweaked
later, so the four numbers belong together in one place in the code.

| Used since it was turned off | Comes back |
| --- | --- |
| 2 hours or more | after **3 days**, or when the 2 hours are reached, if later |
| 1 to 2 hours | after **7 days** |
| less than 1 hour after 7 days | when **1 hour** is reached |

- So never twice in three days.
- Use counts while the window is in front and somebody has touched it lately
  *(suggested)*.
- It comes back when a board is opened, never in the middle of work
  *(suggested)*.

## Shared boards and new users

- A board saved with a TV and sent to somebody keeps the TV. It is dark if it is
  not that person's time to see sponsors.
- Somebody new gets it dark in their first session, and it is dark while
  presenting *(suggested)*.

## Where the ads come from

Our own and friends' things first, then sponsors the maintainer picks. They are
served from our own site, with no tracking. A tagged link lets a sponsor count
the visits on their side.

**No ad network for now.** As looked up in December 2026: AdSense without
personalised ads still uses cookies, and is not allowed in desktop apps;
EthicalAds is by invitation and wants 50,000 page views a month; Carbon wants
10,000 a month.

## What building it touches

- **`.mbrd` format:** a new item `type`. An older build shows an unknown type as
  a plain named card and writes it back untouched (`docs/mbrd-format.md`), so it
  needs no version bump and no `requires`.
- **Privacy page** (`web/privacy.html`): a few lines about the TV and the timer.
- **Brand names stay out of the app.** D2 takes after Braun's TVs and radios. It
  copies no single product, and its name in the app should not mention them.
- The pictures and names on the channels are made up, apart from mbrd's own.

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

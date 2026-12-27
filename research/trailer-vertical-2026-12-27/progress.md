# Progress

## The idea

Five that were weighed. The test: would a stranger stop, get what the app is, and send it on?

1. **You only ever scroll up.** The film is a feed, like the one it is watched in, until the thumb goes sideways and there is
   more there, then in, then out. *First frame:* a photo column and the words "You only ever scroll up." *Turn:* "Try sideways."
   *Last beat:* pinched all the way out, the column was the stem of a letter, and the whole board spells mbrd.
2. **Find the cat.** A heap of three hundred photos and five seconds to find one cat in it, then the app finds it. *First
   frame:* the heap and "Find the cat." *Turn:* time is up. *Last beat:* the cat, large, and back into the heap.
3. **A board with moods.** The board takes its colours and flowers from whatever photo lands on it, so one day goes by in
   moods. *First frame:* coffee, all brown and gold, "mood: Sunday". *Turn:* one night photo turns everything dark. *Last beat:* morning.
4. **It started with a mug.** A finished kitchen plan runs backwards on the Timeline to the one mug it began with. *First
   frame:* the finished board. *Turn:* the mug alone. *Last beat:* it all grows back from the mug.
5. **Say it in flowers.** Somebody types "sorry" and it comes out in flowers. *First frame:* the word half made. *Turn:* the
   answer, in stones. *Last beat:* the name in flowers.

**Picked: 1.** It is the only one that could not be shown anywhere else: the first line is about what the viewer's thumb is
doing at that moment, and the turn is a thing the feed they are in cannot do. Its four words (up, sideways, in, out) are the
product: a board that goes on in every direction. It is one move from first to last with no title cards, and the end is the start from farther away, so it loops.
- 2 holds people best but tells them the app is a search tool, and its payoff is a heap put in order, which is the last film.
- 3 is the prettiest, but a feed is full of filters that recolour things. It says nothing about putting your own things down.
- 4 needs to be explained, and asks for a story in twenty seconds. 5 is the one to send to a friend, but it sells the Collage page and not the board.

## Done

- [x] Last lines: `node lines.mjs` writes `source/made/end.png`
- [x] Board: `node scenes.mjs` writes `boards/board.mbrd` and `credits.json`
- [x] Film: `node shots.mjs` films it in one take, `shots/take.mkv` (about a minute and a half, headless, on the graphics card)
- [x] `node cut.mjs`: `trailer-silent.mp4`, `contact-sheet.png`, `safe.png` (with what the apps cover drawn on)
- [x] Sound: `python sound.py` writes `sound/` and `trailer.mp4`
- [x] Checks: `sync.txt` (`check_sync.py`, librosa), `look/` and `look.txt` (motionmaxxing)

`source/photos` (57 MB), `source/clips` and `source/made` are ignored by git. `source/get-photos.mjs` and `get-clips.mjs` fetch them again.

**Scenes.** One take, 18.25 s, 120 bpm: three flicks up 0 to 4.5, sideways 4.5 to 9.0 (a photo is moved at 5.5), in 9.0 to 10.75,
out 10.75 to 12.75, the name 12.75 to 16.75, back to the first frame 16.75 to 18.25.

**Staged.** The board was made by script, and its 55 cards stand in the shape of the word. The touches are real touch input on the app at
360 by 640, with a dot drawn under each, and the app does the gliding, carrying and zooming itself. The words "mbrd." are never typed: the
last three lines are one cut-out picture on the board, and the thin line the app draws round a cut-out at 10% is hidden. Filmed at Full
quality, the only one where a phone has the flowers. Every picture had been drawn once before the take.

**A muted stranger.** At 1 s: "a phone, it is telling me I only scroll up". At 5 s: "this one goes sideways, it is a surface with photos
on it". At the end: "it is called mbrd, an infinite mood board, free, that is the address". Not understood until 12.5 s: that it is a mood board.

**What still stands.** The end holds still for 3.8 s, so that the address can be read. The clip is not playing: the app's player bar would
cover a fifth of the picture. The pug's face is behind the zoom bar. For the length of the second pinch the photos farthest out are the app's
blurred stand-ins, as they are on a phone. The end lines sit in the middle of the tall picture and leave its top third to the flowers.

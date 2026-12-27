# Progress

## How store-page trailers are built

Read: the "simplest trailer" article on Game Developer and the trailer guide on steampageanalyzer.com. Seen only as search
summaries: Steam's own trailer notes, and Derek Lieu's advice. What they agree on: gameplay at once, no logo first; clear with the sound off; keep the interface on screen;
one thing per shot, 2 to 5 s; variety after the basic loop; highs need lows; nothing shown more than about three times;
end on a peak, one extra beat (the "button"), then name and place.

## Concepts

1. **The quest for the sofa.** A mood board told as an epic open-world game, where the whole quest is one blue sofa.
   Hook: a huge blue fjord, "A vast open world.", which turns out to be a photo card with a note, "This blue. But a sofa."
   Peak: the same fjord, "The final boss.", and the camera pulls out until all the hundreds of cards are one giant
   sofa. Last beat: a small note by its leg, "Will it fit through the door?"
2. **What genre is it?** The same nine photos and one board, cut as a romance, a thriller, a western and a space film,
   only by the Look dial, the palettes and the dark theme. Hook: a calm sea turns sinister in one click. Peak: genres change on every
   beat. Last beat: a biscuit gets the thriller treatment.
3. **One zoom.** A single dive without a cut, from a coffee cup through boards inside boards inside boards. Hook: the camera goes
   through a photo's frame. Peak: ten levels in ten seconds. Last beat: the last board holds the first cup.
4. **Speedrun.** A mood board for a wedding made against the clock, any%, played as a record attempt. Hook: "Wedding in
   60 seconds." Peak: everything lands in the last three. Last beat: the record is undone with one Ctrl+Z.
5. **It never happened.** The Timeline as a time machine: a finished board runs backwards to the one photo that began it.
   Hook: a full board falls apart. Peak: the rewind hits the first card. Last beat: it goes another way.

**Judged.** 2 says "mood" well but needs the music to land, and store pages are muted. 3 is a fine shot with nothing to say
about what the app is for. 4 needs a clock on screen that the app does not have. 5 shows one feature, and a stranger does not care yet
about the board that falls apart. **1 wins**: the joke is in the pictures and the words, not in the sound; the straight
face is the store-page form itself, so every trailer line ("Gather everything.", "Join forces.") is also a true sentence about
a feature; choosing a sofa is what people really make mood boards for; and there is one thing to remember, the giant
sofa made of the same blue the film opens on.

Left out on purpose: mbrd has a real hidden game, which would be the obvious last surprise. `patch-notes.md` says it is never to be
mentioned, because "a thing found by accident stops being found". It is not in the film.

## Work

Run in this order from the repository, all headless and on the graphics card (about 10 minutes):

- [x] Sources: `source/get-photos.mjs`, `get-clips.mjs`, `get-more.mjs` (museum sofas, large landscapes), `get-blues.mjs` (photos for the giant sofa)
- [x] Boards: `node scenes.mjs` writes `boards/` and `credits.json`
- [x] Letters of the name: `node letters.mjs` (the six pictures here are copies of the second trailer's)
- [x] Shots: `node shots.mjs [name ...]` writes `shots/`. `ROUGH=1` makes small, quick ones
- [x] Cut, contact sheet and poster: `node cut.mjs`, from `edit.json`
- [x] Sound: `python sound.py` (numpy, scipy) writes `sound/` and `trailer.mp4`
- [x] Checks: `look.txt` (motionmaxxing), `proof.txt` and `proof/index.html` (cinetic), `sync.txt` (`check_sync.py`)

**Scenes.** 120 bpm, 65 s: the fjord and the note 0 to 6, gather 6 to 11, choose 11 to 16, the 3D sofa 16 to 18, join 18 to 22, light and
dark 22 to 26, boards inside boards 26 to 31, the Timeline 31 to 36, biomes 36 to 44, "The final boss." 44 to 46, the giant sofa 46 to 53,
the door 53 to 55.5, "There is always more room." to 58, the name 58 to 65.

**Muted stranger, from the frames.** At 3 s: a grand landscape was a photo on a board, with a note asking for that blue as a sofa. At 10 s: it is a
mood board, it said so, and files are being dropped on it. At the end: a free, infinite mood board, and the giant sofa.

**Staged, with the app's real features.** The camera is the script's. The giant sofa was laid out by `scenes.mjs`, not by Arrange: 380
cards, 345 of them photos of 159 kinds (some up to four times) and 33 colour cards. The boards inside boards are opened by command once the camera is
at the card, and the app has no such zoom of its own. In the giant sofa's pull back the app gets five frames to one of the film's.
"Pick a side." uses the app's own fade, because its crossfade stands still under the film's clock.
The toolbar is faded out over the two full-frame fjords, and the app's small "Saved" and undo messages are hidden.

**Found on the way.** A dropped sound opens the Playlist window, which covers a third of a small window, so no sound is dropped. At
full size the headless shell stops answering with new frames if a zoom out brings back hundreds of cards at once. It then repeats the last
picture and says nothing (`film.mjs`, `run()`), so look at the end of such a shot.

**What the checks still say.** Motionmaxxing G3: the end card stands still for 1.48 s, its limit is 1.4. Kept, for reading the address. Two
of 61 marked moments have no sound start within 35 ms: the first card of the Timeline, and "The final boss.", which is meant to be nearly silent.
Nobody has listened to it.

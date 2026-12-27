# Progress

**Idea.** The app's own line, "Plan it, see it. Sorted.", is three notes on a real board. The film plays the first two,
loses them in a heap, and the app's Arrange puts the sentence in order. "see it." stays in the middle of the frame from
8.4 s to the end.

- [x] Boards: `node scenes.mjs` writes `boards/` and `credits.json`
- [x] Letters of the name: `node letters.mjs` writes `source/made/mbrd-*.webp`
- [x] Shots: `node shots.mjs [name ...]` writes `shots/` (about 4 minutes, headless, on the graphics card)
- [x] Cut and contact sheet: `node cut.mjs`, from `edit.json`
- [x] Sound: `python sound.py` writes `sound/` and `trailer.mp4`
- [x] Checks: `look.txt` and `look/` (motionmaxxing), `proof.txt` and `proof/index.html` (cinetic), `sync.txt` (`check_sync.py`, librosa)

`source/photos` (57 MB) and `source/clips` are ignored by git. `source/get-photos.mjs` and `get-clips.mjs` fetch them again.

**Scenes.** 100 bpm, 33.6 s: typing 0 to 1.0, the trip 1.0 to 9.6, the Whimsy dial 9.6 to 13.2, ten looks 13.2 to 19.2,
the heap 19.2 to 21.6, Arrange 21.6 to 25.2, the name 25.2 to 33.6.

**Staged, with the app's real commands.** Undo puts the trip's cards down, Delete clears the board, and their messages are
hidden. Arrange is the board's own "Grid rings" by "Date added", so the order the cards were added in decides the sentence.
Which way its rings turn is random in the app: here it is the turn that reads left to right. The camera is the script's.

**What the checks still say.** Motionmaxxing G3 fails: the last shot is 14.4 s, 43% of the film (its limit is 25%), because the
heap, Arrange and the name are one take. Its motion figure is 2.2, under its usual 4.4 to 9.8 (the first trailer has 3.8).
Its G5 script reads the text of a web page. Given the mp4 it answers PASS, but it saw no text, so that says nothing.

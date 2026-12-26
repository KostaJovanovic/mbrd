# Progress

Remake everything: `node research/trailer-2026-12-26/make.mjs`. Retime or reword: change `edit.json`, then `make.mjs cut`.

- [x] Photos (468) and two video clips, with source and licence: `source/photos.json`, `source/clips.json`
- [x] Demo boards: `scenes.mjs` writes `boards/`
- [x] 20 shots of the app: `shots.mjs` writes `shots/`
- [x] End card: `endcard.mjs`
- [x] Cut, captions, contact sheet, poster: `cut.mjs`, read from `edit.json`
- [x] Three music tracks: `music.md`
- [x] Sound, made from scratch by `sound.py` (no samples): `trailer.mp4`. The three tracks are not used

Found on the way:

- The film clock has to run ahead of the computer's own, or Chromium moves CSS animations on by real time and a
  0.7 s fade lasts four frames (`film.mjs`, `t`).
- A shot shorter than its place in the edit pulls every later cut off the beat. `cut.mjs` stops on one now.
- `boards/`, `shots/`, the videos and the downloaded pictures are left out of git (`.gitignore`), and can all be made again.

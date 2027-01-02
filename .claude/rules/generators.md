---
paths:
  - "tools/**"
  - "web/assets/img/**"
  - "desktop/icons/**"
---

# Generators

Moved out of the root `CLAUDE.md`, which points here.

Generators, run when their source changes:
`node tools/gen-formats.mjs` (→ `import/formats.ts`), `tools/gen-stickers.mjs`
(→ `stickers.svg`), `research/wallpaper-photos/ship.py [name...]` (→ the side
pictures in `web/assets/img/wallpaper/` and `ui/wallpaper-photos.ts`, one piece for all that touches in a photo, then `phone_ship.mjs` beside it → `ui/wallpaper-phone.ts`; that
folder is gitignored and only on the maintainer's disk), `node tools/gen-patch-page.mjs` (→ `web/patch.html`),
`node tools/gen-app-icons.mjs` (`tools/app-icons/` → `web/assets/img/icon-*.png`,
`web/assets/img/app-icons/` and `desktop/icons/`, then `npm run icons` in
`mobile/` for Android's; a new icon is also an alias in `AndroidManifest.xml`,
and `tests/app-icons.test.js` holds the lists in step), `node tools/gen-collage.mjs`
(the same gitignored cut-outs → `web/assets/img/collage/` and
`ui/collage-pieces.ts`, for the Collage letters pop-up; `research/wallpaper-photos/licences.md` has the rule
for which cut-outs may ship), `node tools/gen-og.mjs`
(the Collage's flowers → `web/assets/img/og.jpg`, the link-preview picture), `node
tools/gen-screenshots.mjs` (`tools/screenshot-board.mbrd`, which `research/readme-media-2026-12-26/make.mjs` packs → `.github/readme/first-board.jpg` and the two
`screenshot-*.png` that `manifest.json` and the JSON-LD name), `node
tools/gen-splash.mjs` (the `/collage` page's own letters → `splash-light.webp`
and `splash-dark.webp`, the word on the boot cover, and `splash_word_light.webp`
and `splash_word_dark.webp` in `mobile/android/`, Android's start screen). Those last five
are the only generators that need an install, and it is `desktop/`'s: they go
through the sharp the shell already depends on. `gen-og.mjs` and
`gen-screenshots.mjs` also need a local Edge or Chrome, and `gen-splash.mjs`
Playwright's Firefox. The screenshots are of the real app, so they need the dev
server up and a fresh `npm run build`. Their output is committed so nobody else
runs them.

The other `.mjs` under `tools/` are not build steps. `preset-oklch.mjs` and
`gen-tier-palettes.mjs` print numbers that were pasted into `tokens.css` by
hand; nothing regenerates from them and nothing should. `bench-compare.mjs`
and `grime-shots.mjs` are benches, and `shot.mjs` opens the app headless for
one-off checks; each file's header says how to run it.

# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

This file is a **checklist of things that break silently**, not an explanation of
the app. The reasoning lives elsewhere and is not repeated here:

- **[`research/docs/architecture.md`](research/docs/architecture.md)**: how the app
  is put together. The single source of truth.
- **[`.github/CONTRIBUTING.md`](.github/CONTRIBUTING.md)**: how to run it and
  test it, the five easily-broken invariants, style, and what a commit or PR has
  to say. It and `.github/THIRD-PARTY.md` sit there rather than at the root
  because GitHub surfaces both from `.github/`, and the root is kept for files
  that have no choice about being in it.
- **Module headers.** Every file opens with a 2–5 line comment: what the module
  does, key constraint, self-contained. **Read the top of a file before changing
  it**, and keep that convention in anything you add. Inline comments are short
  and state WHY, not WHAT, proportional to the complexity they explain.

There is deliberately no `AGENTS.md`: conventions stated in two places disagree
within a quarter.

**Edit files with the file tools, never through the shell.** Read, Edit, Write,
Grep, Glob; not `cat`, `sed -i`, a heredoc or a throwaway Python script, and
this holds over any harness setting that says to prefer the shell. The reason is
review: a tool edit lands as a diff somebody can read, and a `sed` rewrite lands
as an opaque command whose effect has to be reconstructed from the file
afterwards. The shell is for commands that are commands: `npm test`, the build,
`git`, `tools/serve.py`.

## Committing

**`save.bat` is the only way to commit. Never run `git commit` or `git push`
directly.** A commit made around it stamps nothing: the version in `version.js`
and the service-worker epoch fall behind, and the bundle, `404.html` and
`patch.html` go out as whatever was last built. From a terminal:

- `save.bat quick-commit "message"` commits, with no menu and no prompts.
- `save.bat quick "message"` commits and pushes, with no menu and no prompts.
- Run it from PowerShell: `.\save.bat quick "message"`. Not from Git Bash, which cannot start a .bat from a path with spaces and puts its Unix `find` ahead of the Windows one the script uses, and the same with
  `quick-commit`.

Both run every step an interactive save runs, answer every question with the
choice that loses nothing (no `git init`, no pull, no force push), and exit
non-zero on any failure, a push that did not happen included; the commit is
then kept locally. An empty message becomes `v<version>`.

**A version is `<full>.<middle>.<commits since either moved>`**: `0.0.965`, then
`1.0.0`, `1.0.1`. Every commit adds one to the last number, the one a push or a
release makes included, and that is all an installed app needs to update. Only
option 8 in the menu (`save.bat middle`) moves the middle one: a release for all
four systems, as `1.1.0`. **Until the maintainer runs it the app says 1.0.x.** In the
patch notes new work goes into the group of the newest version, now v1.1 "Call
your friends.", never into a group of its own.
`save.bat crown` makes the commit the next full release (`2.0.0`): never run it
without being told to. The patch notes carry no versions, only the total commit
count (`commits: 921 - 963`), which never starts again.

**Never add `Co-Authored-By`, "Generated with Claude Code", or any other
Claude/AI attribution** to a commit message or a PR description.

**Commit freely; never push.** A commit on the current branch, `main` included,
needs no permission and no branch of its own; that is `save.bat quick-commit`.
Anything that leaves this machine (`save.bat quick`, `git push`, `save.bat
release`, answering yes to `save.bat`'s push prompt, `gh workflow run`, `gh pr
create`) is the maintainer's to run, every time, even when the work is
finished and the push looks like the obvious last step. Say the commit is ready
and stop there. The reason is that a push deploys: wrangler serves the
committed bundle, and `save.bat release` publishes four installers that the
updaters in every installed copy then read.

## Commands

```bash
npm test                          # node --test over tests/**/*.test.{js,ts}; no install, no deps
node --test tests/state-history.test.js                            # one file
node --test --test-name-pattern "undo" tests/state-history.test.js # one test
python tools/serve.py [port]      # dev server on 6273; server.bat on Windows
npm run test:browser              # the browser suite (tests-browser/), local only; Playwright from desktop/
```

Everything below needs `npm install` first (four devDependencies). `npm test`
never does:

```bash
npm run dev         # esbuild watch → web/assets/app.js; edit, then refresh
npm run build       # minified bundle + /collage's + the three lab bundles; this is what ships
npm run lint        # oxlint, correctness only; adding a formatter is a regression
npm run typecheck   # tsc -p tsconfig.json (noEmit set there), strict, every .ts under web/assets/js
save.bat            # asks whether to push → version stamps → build → commit → push
save.bat crown "message"         # quick-commit, and this commit becomes the next X.0.0
save.bat release    # the same, pushed, then GitHub builds Windows + Android and publishes
save.bat release all # the same, with macOS and Linux too: four systems, ten times the minutes
save.bat middle     # release all, and the version is the next X.Y.0
save.bat portable   # build the web bundle, then desktop/portable/; no commit
```

`save.bat` does not rebuild `desktop/portable/`, the portable copy. That is
option 6 in its menu, or `save.bat portable`. It builds the web bundle first,
because electron-builder copies `web/` as it is. It takes about ninety
seconds and can download Electron, and the folder is gitignored, so nothing
built there is committed, pushed or deployed. A failed build leaves the old copy
in place. It needs `desktop/node_modules`.

**A release is `save.bat release` (option 3 in its menu), and nothing else**,
and it is the maintainer's to run (see Committing). **This repository has to be
public**, and **a release file's name is a contract** the updaters find their
file by, which `tests/desktop-package.test.js` holds. The workflow's mechanics
are in `.claude/rules/release.md`.

**The desktop app stays on Electron**, not a system webview (Tauri, WebView2), by
the maintainer's decision of 2026-12-28.

The desktop shell is a **second package** under `desktop/` with its own
`node_modules`, and needs its own `npm install` before any of this:

```bash
desktop.bat                         # Windows: install, build, watch the web bundle, open
desktop.bat portable                # Windows: repackage desktop/portable/ and run it
npm run desktop                     # build the shell and open the app
npm run portable                    # → desktop/portable/, a runnable copy
cd desktop && npm run typecheck     # outside the root tsconfig on purpose
```

`desktop.bat` is the launcher to use. Over `npm run desktop` it adds three
things. It installs both packages' dependencies on a fresh clone. It builds the
web bundle first: Electron serves `web/` off the disk you are editing, but
`index.html` loads `assets/app.js`, so without a build an edit to a `.ts` file
opens the previous bundle and reads as a change that did nothing. And it keeps
`npm run dev` watching in the same console (`start /b`, so its build errors
land there) while the app is open, and stops it when the app closes. A watch already running in another terminal is reused and
left alone. It also clears `ELECTRON_RUN_AS_NODE`, which an Electron-based
editor sets in its integrated terminal and which makes `electron .` boot as
plain Node: `app` is undefined and `main.ts` throws on its first line.

**`Ctrl+R` reloads, and only `desktop.bat` rebuilds for it.** The window reads
`web/` off the disk fresh on every request, so a reload shows the last *build*.
Under `desktop.bat` the watch has made that build a moment after the save.
Started any other way (`npm run desktop`), nothing watches: run `npm run build`
or `npm run dev` first. The Reload row is in the View menu. Nothing watches
`desktop/` itself, so a change to the shell (main, the menu, the title bar)
needs the window closed and `desktop.bat` run again. The shell's own traps (the
title bar page, `portable/data/`) are in `desktop/CLAUDE.md`.

**A board with nothing on it is never saved**, in the apps or on the web: no
file, no row in the board list, no session. Nor is the example board until
something new is added to it, and then it takes the name any new board gets
(`defaultBoardTitle()`). The title card, the hints, the TV and a note with no
words are nothing; a fence is something. A new way to store a board asks `nothingToKeep()`
(`storage/storage.ts`) first. A board that has a file or a row already goes on
saving when it is emptied, or what was deleted would come back.

**Every desktop board is a file.** `desktop/boards.ts` keeps the boards folder:
`Documents/mbrd`, or `boards/` in the data folder of a portable copy or of a
run given `--user-data-dir`. That last rule keeps the smoke test out of
Documents. **A portable copy also lists the computer's `Documents/mbrd`**, each
board under the name of the place it is in, with one button that copies it to the
other place; a new board stays in the portable copy. Settings > Boards folder picks another (`boards-folder.json` in the
data folder), and boards left in a folder used before are listed from there.
A picked folder that is missing at the start is never made again: an empty one
would read as every board deleted. The autosave (`session.ts`) writes the board on screen to its file
(`saveDocument()` in `storage/storage.ts`), and the store keeps only which file
that is and where the view was, never a copy of the board.
Android keeps the same folder through `MbrdBoards.java`: `MbrdRoot`'s, which
is `Documents/mbrd`, and its bin is `.trash/` inside it. **Android 11 and later
ask for no permission, and hide from the app every file this install did not
make**: `exists()` says yes to one, `canRead()` no, so test `canRead()` before
counting on a board there. A test build keeps its own folder,
`Documents/mbrd TEST`.

**While editing, run the test files the change touches; the whole suite once,
before a commit.** Use `run_in_background` for anything over a minute (phone
runs, filming, picture generation), one step per command, and never wait with
`sleep` or a loop. A speed comparison needs the PC to itself, so one agent does
all the measuring.

**A one-off browser script imports `openApp()` from `tools/shot.mjs`**, and waits
for a condition, never a fixed time over half a second. After editing
`index.html`, run `node tools/gen-shell.mjs` before the tests.

The lint is oxlint plus one vendored plugin, `tools/oxlint/anti-slop`, which is
why `@oxlint/plugins` is a dependency. Its rules are the single departure from
correctness-only and a narrow one: each fires on a way of writing TypeScript
that hides a mistake, never on layout. The argument is in `.oxlintrc.json`'s
header.

Generators, what each writes and which need an install, are in
`.claude/rules/generators.md`.

**A refresh alone is not enough.** The app is TypeScript, the browser gets one
esbuild bundle, and `index.html` loads `assets/app.js`, so an edit needs
`npm run dev` running.

**`npm test` needing no install is load-bearing.** Node strips types natively
from 22.18, which is why `engines` says 22.18 and `erasableSyntaxOnly` is on:
an `enum`, `namespace` or parameter property would make the whole suite
unrunnable without a loader. tsc refuses them first.

**CI never goes red for something this machine could have caught**, by the maintainer's
decision of 2027-01-02. Run `npm run check` (lint, types, tests, smoke) before saying a
commit is ready, and go by its exit code, never by the last lines. `save.bat` runs it before every push and
stops on a failure. A check added to `ci.yml` goes into it too. It cannot see what only Linux or Node 22 gets wrong.

**`npm test` alone is not the bar.** CI runs two jobs side by side: `npm test`
with no `npm ci` (the only thing keeping the zero-install claim honest), and
lint, typecheck, build, a parse of every committed module and both Python
tools, and `node tools/smoke.mjs` (headless boot, example board, no console
error; Playwright from `desktop/` locally). **The deploy does not wait for
them:** Cloudflare's git connection deploys every push to main, red or green.
The build leg catches what `npm test` cannot: an unresolvable import, or
a dynamic import naming something that moved. The parse leg catches syntax
errors in modules no test imports (most of `ui/` and `canvas/`), but only after
the push, so `node --check` and `python -m py_compile` locally are faster.
**No leg typechecks `desktop/`.** CI checks `mobile/`'s types but not the
shell's, and lint is all it gets, so a change there needs `cd desktop && npm run
typecheck` locally, because nothing after the push will catch a type error.

**The typecheck leg does not reach everything, and the parse leg is why that is
survivable.** `include` is `web/assets/js/**/*.ts` and nothing else, so
`tools/` (the generators, and the vendored `anti-slop` plugin, which
`.oxlintrc.json` also ignores) is outside it, as are the six `.js` files left
under `web/assets/js`: the four classic workers, which need `importScripts`
(`import/tiff-worker.js`, `import/heif-worker.js`, `mesh/occt-worker.js`,
`optimize/media-worker.js`), the module worker `canvas/matte-worker.js`, and
`version.js`, which `save.bat` stamps. Every one of those is *parsed* by the
parse leg, and the five workers by `tests/imports.test.js` too. Nothing is
typechecked twice and nothing is silently excused, but "green typecheck" means
the app's TypeScript, not the repository.

**`tsconfig.json` closes its ambient types (`"types": []`) and that line is not
optional.** tsc discovers `@types/*` by walking node_modules *upwards*, so an
`@types/node` in a home directory joins the compilation of a browser-only app
and every `setTimeout` handle stored in a `number` goes red. It reproduces on
one machine and never in CI. Deleting the line makes the check depend on what is
installed two directories above the repository.

There is **no browser-driven suite** beyond the smoke test, which checks only a
clean boot console with the example board open. Pan and zoom, drag and marquee,
and save → refresh → recover are checked by launching the app and looking.

## Mobile app (`mobile/`)

The Android shell is a **third package** under `mobile/`: Capacitor around the
same `web/` tree, with no fork of the app code. `mobile.bat` is its launcher
(`mobile.bat apk` builds only), and it needs JDK 21 and the Android SDK,
platform 36. `mobile/README.md` is how it fits together. What breaks silently:

- **The APK carries a copy of the site.** `mobile/tools/stage-web.mjs` copies
  `web/` into `mobile/www/`, and `cap sync` puts that in the APK, so an edit
  shows on a phone only after `mobile.bat` runs again. The staging refuses a
  bundle older than its sources, which is why the release job builds the bundle
  first: a fresh checkout writes `app.js` before every `.ts` under it.
- **The bridge is the desktop's shape.** `mobile/bridge/mbrd-bridge.ts` defines
  `window.mbrdDesktop` as `desktop/preload.ts` does, at `bridge: 3`, so
  `main.ts` wires the phone through the branch it already has. A key added to
  `Bridge` in `platform/electron.ts` needs the same key there.
  `tests/mobile-bridge.test.js` holds the two in step as text, and
  `npm run typecheck` in `mobile/` checks the types. CI runs that check with
  the root's tsc (`npx tsc -p mobile/tsconfig.json`, no install in `mobile/`),
  and `npm run lint` covers `mobile/bridge` and `mobile/tools`.
- **`/_capacitor_file_/` and `/_capacitor_content_/` answer 404**
  (`MbrdWebViewClient.java`), because they would hand any page script a reader
  for every file the app can reach. Do not route them back in, and do not
  install a general-purpose Capacitor plugin as a shortcut. Every check lives in
  the Java plugins: a crafted file that finds an XSS can call them directly.
- **Only the board fills the space round the clock, camera and gesture bar.**
  Buttons, panels and windows keep their full gap below or above it: write
  `calc(12px + env(safe-area-inset-top))`, never `max(12px, env(…))`.
- **One test app on the maintainer's phone, and it is called "mbrd TEST".** It is
  installed as `com.valjdakosta.mbrd.bench`, over the copy before it, beside the
  real `com.valjdakosta.mbrd`. **It is always as new as possible**: install the
  newest build, the branch being worked on included, before testing and after a
  change, and never put an older one back. Never add a third copy under another id. The name
  goes on every launcher icon: each alias in `AndroidManifest.xml` takes it from
  `strings.xml`, so changing the application's label alone is not enough.
- **The release key is forever.** Android refuses an update signed with another
  key, so a new key strands every installed copy. The steps are in
  `mobile/README.md`, and the key is the maintainer's, kept offline.
- **`versionCode` is `COMMIT_COUNT`** (`mobile/tools/stamp-version.mjs`, from
  `version.js`), and Android refuses an update whose code does not grow. Every
  sync stamps `build.gradle` again, so the committed copy can lag behind. Never
  set either number by hand.
- **The CSP comes from `web/_headers`**, through `desktop/csp.mts`, into the
  staged `mbrd-csp.json`. `serve.py` sends none, so a policy mistake shows only
  in a built APK. `tests/csp.test.js` holds the staged file against a fresh
  parse.

## The address

**mbrd.app is the main address**, by the maintainer's decision of 2026-12-29.
mbrd.valjdakosta.com stays up: browsers keep boards for each address, and it is
where `ui/moving.ts` brings them over from once `MOVING` is on. What is left to do
is in `research/mbrd-app-domain-2026-12-29.md`.

## Never hand-edit these

| file | why | what fails |
| --- | --- | --- |
| `web/assets/js/version.js`, the `VERSION` line in `web/sw.js` | `save.bat` stamps both by regex | reformatting breaks the stamp silently |
| `web/404.html` | byte-for-byte copy of `index.html`, remade by `save.bat` | `tests/notfound.test.js`, on one byte |
| `web/collage.html`, `web/assets/collage.js`, `web/assets/collage-worker.js` | the page at `/collage`: the Collage letters pop-up's markup copied from `index.html` by `tools/gen-shell.mjs`, and its bundle (`npm run dev:collage` watches it). The worker packs the letters for the page and the pop-up both, and no watch rebuilds it: `npm run build` after a change to `ui/collage-pack.ts` or `ui/collage-worker.ts`. **The pop-up and the page share all their code and look the same**; what differs is a `CollageHost` (`ui/collage-box.ts`, `ui/collage-page.ts`) | `tests/collage.test.js`; the bundle drifts silently |
| `web/patch.html` | generated from `patch-notes.md` | nothing; `save.bat` regenerates it and a hand edit is overwritten |
| `web/assets/js/import/formats.ts`, `web/assets/stickers.svg` | generated | |
| `web/assets/app.js` | the bundle, and it **is committed**: wrangler serves `./web` statically, so the last committed bundle is what visitors get | drifts behind its sources |

Also: **no apostrophes anywhere inside `SHELL` in `web/sw.js`**, comments
included, because `tests/sw.test.js` reads that list by pulling out single-quoted runs.

## The user's words for things

- "The photos that enter/slide in from the side(s)" is the **wallpaper**:
  `web/assets/js/ui/wallpaper.ts`, `wallpaper-pieces.ts`, `css/wallpaper.css`.
  Search the code for the user's description under a few names before saying a
  feature doesn't exist. **It never disappears while the board is panned or
  zoomed, on a phone included**: do not hide or fade it to save frames. The
  one way off screen is its own slide past the edge as the board is zoomed in,
  with the pull of a pan: on a phone almost gone at 60%, fully gone by 100%.
  **A phone has a wallpaper at Full only**, none at Balanced and Light
  (`wallpaperAllowed()`), by the maintainer's decision of 2026-12-27. **Things that touch in one photo stay one piece**: never
  cut a wallpaper photo through its flowers, and never generate new wallpaper
  pictures unasked.

- **Flowers in a pop-up never overlap its buttons**, still or while it moves.
- **Few words in menus, questions and toasts**: a title and at most one short sentence, only for
  what the button does not already say. No explanations.
- **New glass buttons and panels take the size, corner (`--leaf`) and shadow of those beside them**,
  at every Whimsy level, and what opens under one leaves a clear gap (12px at the top right).
- **The sticker groups stay apart**, with a line between each: never one grid of them all.
- **The padlock of a card locked for others shows only on hover**, or when selected by a finger.
- **New motion looks like the motion already here, never a spring or a bounce of
  its own**: the `--dur-*` and `--ease*` tokens, `animMs()` (0 at Light), fades
  alone under reduced motion. What grows or slides takes `--ease`, which never
  overshoots. Find a like thing in the app and move as it does.

## Boards edited together (built, not online)

The plan is `research/multiplayer-2026-12-30.md`. The maintainer's decisions of
2026-12-30:

- **The first version is multiplayer hosted by the owner's machine**, peer to
  peer: the board and its files are stored there, and that copy is the only
  truth. No Google Drive and no other cloud in it.
- **No board and no file is ever stored on the maintainer's Cloudflare**, for
  privacy, cost and responsibility.
- **Joining is a click on the link and one pop-up**, with no account and no
  drive. The link opens in the apps or on the web. **Or a short code, typed into the app**
  (`live/code.ts`): a new one each time Host is pressed, dead when hosting stops, and
  the owner still lets each person in. A test build for the phone is staged with
  `MBRD_MEET=ws://localhost:6290` and `adb reverse`; stage again without it after, or
  `tests/csp.test.js` fails.
- **The owner lets each person in**, as in Google Meet: the link alone opens
  nothing.
- **Everything of it is in one pop-up, Collaborate** (`openCollaborate()`, `ui/collab-box.ts`),
  opened from the sidebar, or while people are together from **the button at the top right**:
  the same icon and how many are on the board. **Beside it, on its left, is the chat's**, with how many messages are unread, and
  the two are always the same width (`#people`, `ui/live-people.ts`). A new message is a plain red dot, never a (!),
  on the chat's and on Chat in the pop-up; the people's never has one. On a sideways phone the two have the corner,
  and the zoom bar is on their left.
- **In it the people go round the title card** as circles with their letter (`ui/collab-orbit.ts`),
  each at a speed and in a direction of its own, in front of and behind each other. Over the title
  card all stand evenly spread; over a person only they stop, the others fade, and a small card has
  plain buttons side by side, never a switch: Go to, Make viewer or Make editor, Remove. Nothing
  moves at Light. No Change name and no Allow all.
- **Who waits to be let in is in the pop-up, and while that is closed also in a card under the two buttons** that
  slides in from the right as the left sidebar does, stays 5 seconds with a line filling along its foot, and slides
  back (`ui/live-door.ts`). On a phone it lies over the two buttons, and held sideways over the zoom bar too. Whoever was not answered goes on waiting in the pop-up. Never rows of a menu.
- **Chat and comments are a panel at the right** (`#talk`, `ui/talk.ts`), where the title card's is,
  opened and closed by each person for themselves.
- **Another person's selection is the app's own ring in their colour**
  (`setTheirs()`, `canvas/items.ts`), so it has the card's lean and the Whimsy corners.
- **Whatever would put people off the board asks first** (`mayLeave()` in
  `ui/live-host.ts`): a new way to replace the board or leave the page goes
  through it.
- **The owner is the admin and may do anything.** Each card is quietly tagged
  with who added it, and only that person or the owner may delete it for good.
  People may lock their own cards. Anybody may bin a card that is not locked: the
  person who added it gets a small (!) on the drawer icon, and in the drawer it
  carries the name of whoever binned it.
- **Only the owner adds a file over 50 MB.** Anybody else's waits for the owner
  to approve or deny it, in that card.
- **Several people type in one text at once**, as in Google Docs, never one at a
  time. The one exception is a document near 1 MB or larger (`DOC_ALONE`,
  `canvas/shared-text.ts`), by the maintainer's decision of 2026-12-31: whoever
  opens it first writes in it, and the others read. Alone there is no such limit.
- **A guest has Save, Export, Share and Duplicate**, and what they make is a
  separate board of their own. Without one of those, nothing stays with them
  after they leave.
- **A board keeps one link** until the owner makes a new one, and somebody let in
  once comes back without asking. **The owner presses Host every time**: opening
  a board never starts it.
- **In this version too:** a second link that only lets people look, going into
  the boards inside a board, chat, and comments. Somebody who may only look can
  still chat, comment and save a copy. Chat is gone when hosting stops, comments
  are saved in the board, and a guest's copy has neither. **Voice and the relay for
  blocked networks are for later.**
- **The introducer's address is `meet.mbrd.app`** (`INTRODUCER`, `live/meet.ts`), never
  a `workers.dev` one, which has the maintainer's name in it. `wrangler deploy` in
  `introducer/` publishes it, and only when asked for, as with any deploy.
- One small program on the maintainer's Cloudflare may introduce the browsers to
  each other. Nothing of a board goes through it.
- **Lag is unacceptable**: a person's own edit never waits for the network.

**What breaks silently in it:**

- `LIVE_VERSION` (`live/protocol.ts`) goes up with every change to what the two sides say to each other: a guest
  with another number is told the copies differ.
- **The Timeline cannot be moved while hosting**, and Undo is each person's own: a step of somebody else's is
  never in it (`setApart()` in `history.ts`).
- A text open on several machines is written on its card by the owner's machine only (`live/texts.ts`). An editor
  that saves by itself while `shared` is set writes over the others' letters.
- Lock (who may change a card) is not Anchor (it does not move).
- `mbrd://join/` is matched whole in `desktop/argv.mts` and `MbrdShell.java`: any web page can open one.

## Quality levels are global

A level means the same on every device; only the starting level may depend on the
device. Never add a drawing rule for looks that asks whether it is a phone. The
one exception is the wallpaper, which a phone draws at Full only. The code does not follow this everywhere yet: the decisions and the work left are in
`research/quality-levels-and-phone-zoom-2026-12-25.md`.

## Palettes

**The default palette is Dynamic**, in Neutral's colours while there are not
enough photos on the board.

**Neutral is neutral everywhere, Softish included**: grey board, menus and
cards, with its own yellow and green, and never an orange accent. As Cloudflare
does it: what is on (ticks, sliders) is black, white in the dark, and blue is
only for main buttons, links and outlines. **A palette with a colour themes
everything at Softish**: board, menus, bars, cards and fences.
**In the dark nothing is brown**: charcoal boards with a hint of the palette
(clearly coloured at Softish), and notes stay light paper with dark words.

## Typefaces

**The app's serif is Vollkorn**, the sidebar's "mbrd." included. **The Collage's
letters stay Fraunces**, on the board, the loading screen and the app icon.
Source Serif 4, Fraunces, Playfair, IBM Plex Sans, Unbounded and Overused
Grotesk are choices in the font menus.

## Where a change goes

- **A user-facing action** → an entry in `cmds` (`commands.ts`), never a second
  event listener. A toolbar tool is also a `<button data-cmd>` in `index.html`.
- **A setting** → one entry in `ui/settings-schema.ts`.
- **A menu** → `ui/menu.ts` renders every menu in the app. A hover flyout is one
  entry in `FLYOUTS` (`ui/flyout.ts`); `openAnchored()` opens a non-cursor one.
  **Never a second menu implementation.**
- **A file type** → a branch in `classify()` plus an entry in `RENDERERS`, both
  in `canvas/renderers.ts`.
- **A 3D format** → a module under `mesh/`, an entry in `KINDS` and one in
  `PARSERS`, all reachable from `mesh.ts`. `classify()` needs no edit: it asks
  `meshKind()`. **Every reader must be synchronous**: the per-parse ceilings in
  `mesh/shared.ts` and the `lift` retry in `canvas/model.ts` both rest on there
  being no `await` under `parseMesh()`, which is why `mesh/zip.ts` inflates by
  hand instead of using `DecompressionStream`.
- **A thing the viewer can show** → one entry in `VIEWS` (`ui/viewer.ts`). Its
  teardown is load-bearing: a mounted `<video>` keeps its decoder, blob URLs are
  this module's to revoke, a parsed PDF holds the whole file.
- **An arrangement** → a pure `(items, opts) => [{x, y}]` in
  `arrange/arrangements.ts`.
- **An icon** → a `<symbol>` in `web/assets/icons.svg`, referenced by name. A
  misspelled id fails *silently* on screen; `tests/icons.test.js` is what
  catches it, in both directions.
- **A stylesheet** → a `<link>` in `index.html`, and nothing else by hand.
  **Document order is the cascade** and `quality.css` wins on it rather than
  on specificity. `APP_CSS_ORDER` (`tests/helpers.js`) reads the links, and
  `tools/gen-shell.mjs`, which `save.bat` runs, writes them into `SHELL`
  (`web/sw.js`) between its two markers, along with `404.html`.
  `tests/css-order.test.js` fails when a commit went round it. `patch.html` is
  generated too.
- **An id**, written in `index.html` or handed to a node at runtime by a
  module, is how the sheets address the furniture. A rename fails *silently*:
  the selector stays valid CSS and matches nothing. `tests/element-ids.test.js`
  checks both directions, the job `tests/icons.test.js` does for icon names.
- **A tool for AI apps** (the MCP server) → an entry in `TOOLS`
  (`platform/mcp-tools.ts`) and a handler in `ui/mcp.ts`; one that edits the board
  also goes in `EDITS` there. **An AI app may do everything the app can, but what is
  destructive is approved by a person**: such a tool is marked `asks` and calls
  `approve()`, and nothing goes round it. A path it takes is checked in
  `desktop/mcp-link.ts`, never in the page.
- **A sound** → nowhere. The interface makes none, by the maintainer's decision.
  Only the hidden cleaning game does (`ui/clean/sound.ts`).
- **A cloud provider** → a module under `storage/cloud/` exporting a
  `ShareProvider`, its id in `PROVIDER_IDS` (`cloud/provider.ts`) and its object
  in `PROVIDERS` (`cloud/cloud.ts`), its identifiers in `cloud/config.ts`, **its
  API host in `connect-src` in `web/_headers`**, and its sign-in page in
  `tests/csp.test.js`'s `NOT_FETCHED`. That last one is because the sign-in is
  *navigated* to and not fetched, which is the only shape of URL allowed to be
  absent from the policy. Implementing `store` as well as the share methods is
  what lets it keep boards in sync; a provider that cannot is absent from that
  half rather than failing in it. The picker, once there are two, is one
  `openAnchored()` call and never a second menu. `research/docs/cloud.md` is the
  specification. **The rule in `config.ts` is both identifiers or neither, and
  `tests/share.test.js` is what holds it**. A client id with no API key is the
  one state worth a test, because sign-in and upload both work and only the
  recipient's fetch fails, days later, with nothing to explain it.
  `canShareLink()` is the switch that keeps the rows absent rather than broken,
  so either state is a legal checkout. The web pair, the desktop client and its
  secret, and `GOOGLE_ANDROID_CLIENT` all ship filled, safe in the clear (the
  argument is in `config.ts`'s own header). **The API key is restricted to the
  Drive API and never by referrer**: the apps send none, and shared links would
  stop opening in them. When both halves are
  present the test also checks they are the shape Google issues, which catches
  the usual paste of a client *secret* where the client id goes.
- **A new class of asset reference** → `itemHashes()` / `timelineHashes()` **and**
  `boardHashes()` in `storage/mbrd.ts`, the one walk the cloud sync uploads from
  (`boardAssetHashes()`) and the web autosave's sweep keeps from
  (`storage/session.ts`). The packer and that walk are two implementations bound
  by an assertion in `tests/mbrd.test.js`; a class added to one and not the
  other means the sync silently stops uploading a whole category, or the
  autosave deletes it from the browser, and the board comes back with holes in it.
- **A size ceiling** → a `CeilingId` and a risk sentence in `consent.ts`, a
  `throw oversize(...)` where the number is measured, and a `lift()` at the
  nearest async caller that knows the file. **No ceiling refuses anything on its
  own.** The numbers stay where they are argued (`IMPORT_LIMITS`
  (`import/budget.ts`), `LIMITS` (`storage/zip.ts`), `MAX_TRIANGLES`
  (`mesh.ts`), `MAX_ART` (`import/artwork.ts`)), and `consent.ts` holds only the
  prose and the decision.
- **Do not split `canvas/input.ts`.** One pipeline, exactly one active gesture.

Two traps in that list, both found the hard way:

- **A button that opens a menu must call `justDismissed()` first.** The menu
  closes on outside `pointerdown` in the capture phase, and the button is
  outside it, so the second press already closed it and the `click` reopens it.
  No toggle written in the opener can see this.
- **A native `<select>` stops being one only when there is something it cannot
  do**, never for consistency. The bar, and who has cleared it, is in the
  `PickerControl` block in `ui/settings-schema.ts`.

## Structural rules the tests enforce

- **The layering graph:** `util/geometry <- state <- {import, storage, canvas}
  <- ui`, with `canvas/` reaching `import/` only for the generated format
  catalogue. `tests/layers.test.js` checks both halves and its `DEBT` map of
  known inversions **is empty and may only shrink**. `optimize/` is unranked on
  purpose.
- **`state.ts` is the only door**, and the base layer under it may never import
  it back. `tests/layers.test.js` holds that list too.
- **A lower module that needs the interface gets it injected, never imported**:
  `setOverlays()` (`notify.ts`), `setAssetNameLookup()`, `setNoteMenu()`
  (`canvas/notes.ts`). Unwired, each is a no-op, which is what keeps those
  modules loadable in a test with no browser.
- **No module touches `document` at import time**; export an `init*()`. Seven
  are exempt and `tests/imports.test.js` names them: `main.ts`,
  `ui/appearance.ts` and the five workers.
- **No module carries `@ts-nocheck`.** `tests/ts-debt.test.js` counted the
  migration to zero and is now a plain guard.
- **Import paths are case-sensitive on the deployed host and not on Windows.**
  CI runs on `ubuntu-latest` for this, but reports after the push and the deploy
  does not wait, so match the filename exactly.

## Safety rules

- **The hand-written binary readers parse files the app did not write**:
  `storage/zip.ts`, `mesh.ts` and everything under `mesh/`, `import/artwork.ts`,
  `import/preview.ts`, `import/document.ts`, `import/containers.ts`,
  `import/pureref.ts`, `optimize/opus.ts`. All bounds-check before allocating. A change near them
  wants a test that feeds it something broken.
- **Those readers throw two different things and the difference is load-bearing.**
  `Oversize` (`consent.ts`) means "this is larger than the number somebody wrote
  down": a question, carried up to whoever owns the file, and lifted with a
  `lift` flag if they say yes. A plain `Error` means the file does not say what it
  means: an offset past the end, two entries under one name, a count that is not
  an integer. **`lift` must never reach the second kind.** A ceiling that stops
  being liftable, or a corruption check that starts being one, both look like a
  one-word edit and neither is.
- **Anything new that writes the user's board, their shelf or their session
  asks `notUsersBoard()` first** (`onboarding.ts`). The not-found board and
  the benchmark's `#bench` board are on screen with the user's id and folder
  underneath, and a writer that does not ask files a generated board over
  theirs. `tests/bench-guard.test.js` holds the writers that exist.
- **`setRiskPrompt()` unwired allows everything**, unlike storage's `setPrompt()`.
  Argued at length in `consent.ts`; the short version is that a module with no
  interface attached must not invent a refusal, and this is what keeps `import/`,
  `storage/` and `mesh.ts` loadable in a test with no DOM. It also means the
  ceilings are only as good as `main.ts`'s wiring. If that line goes, nothing
  fails, and every limit in the app silently becomes no limit.
- **Nothing that reads a foreign document may touch `innerHTML`.**
  `ui/markdown.ts` and `ui/documents.ts` build trees with `createElement` and
  `createTextNode` only, so there is no escaping to get right. The one exception
  is SVG in `ui/documents.ts`: parsed detached and walked against an
  **allow-list**.
- **`web/_headers` is a CSP nothing here runs.** `serve.py` sends no headers, so
  a mistake is invisible locally and is a picture that does not draw on the
  deploy. `tests/csp.test.js` is the whole substitute: it checks the inline
  `<script>` hashes in `index.html` against their bytes, the embed hosts against
  `canvas/embed.ts`, the one `connect-src` host against `optimize/media.ts`, and
  the worker exemption. **A new embed provider is two edits.**
- **No inline `style=` anywhere.** `style-src` carries no `unsafe-inline`, and a
  hash covers an element, never an attribute. Setting `.style` from script is
  fine; a `style` attribute in markup is not.

## Two ordering rules in `index.html`

1. **`#sidebar`, `#header-panel`, `#talk`, … `#toolbar`, `#timeline-strip`,
   `#nowplaying`, `#tour`.** Every rule that steps one of these up a tier is a
   *general sibling combinator*, which only looks forward. Move any of them
   above its dependents and a layout breaks silently, and only in one state:
   on a phone, or while the timeline is open, or while something is playing.
2. The strip and the player share one gap along the foot, `--foot-left` /
   `--foot-right`, defined once at `:root` in `chrome.css`. A panel opening at
   either end widens it for both.

## `/patch`: a document wearing the app's cascade

`web/patch.html` is generated from `patch-notes.md`; the rest of what matters
when touching it is in `.claude/rules/patch-page.md`. Two rules hold everywhere:

- **`patch-notes.md` is the only place the page's prose is written, and it is
  the author's to write.** Do not add releases, fill a version gap, or edit the
  prose.
- `main.ts`'s `isPatch` branch stays and is **not dead**: `sw.js` precaches
  `patch.html`, so a returning visitor can be handed a cached copy from back
  when the page did boot the app. That branch reads no session and freezes the
  preference store, which is what keeps such a copy harmless.

## The lab pages are benches, not pages of the site

`web/lab.html` and `web/lab-grime.html` build with `npm run dev:lab` and
`dev:grime`. What sets them apart is in `.claude/rules/labs.md`.

## Reporting work

Call out **`.mbrd` schema, generated-catalogue and service-worker cache changes
explicitly**.

## Where the reasoning lives

`research/docs/` holds the specifications:
[`look.md`](research/docs/look.md) (read it before changing how anything looks),
[`mbrd-format.md`](research/docs/mbrd-format.md),
[`layout-settings.md`](research/docs/layout-settings.md),
[`browser-support.md`](research/docs/browser-support.md),
[`cloud.md`](research/docs/cloud.md).

`research/` holds why things are the way they are, in two tiers: open work at
the top level, and carried-out work in `old/`. See `research/README.md`.
**Nothing in `old/` is authoritative**: if it disagrees with the code, the code is right.

**Only `research/docs/` is public**, by the maintainer's decision of 2027-01-02. Git
ignores the rest, and the only copy is on the maintainer's disk: never force-add any of
it, never run `git clean -x`, and let nothing the app, the tests or CI runs read from it.

`window.mbrd` is a deliberate console handle, and `main.ts` names all eight
keys: `board`, `bus`, `vp`, `cmds`, `selection`, `perf`, `debugGrips`, `joins`.
`mbrd.joins()` prints every connection's routing verdict.

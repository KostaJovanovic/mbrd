# mbrd for Android

The Android shell of mbrd: Capacitor around the same `web/` tree the website
serves, the way `desktop/` wraps it for a computer. There is no fork of the app
code. The decisions are in `research/old/apps-2026-09-13.md` §5, and the tasks
in `research/old/apps-tasks-2026-09-13.md`, groups J to O.

Nothing here reaches the website: `web/` never sees it. iOS is written down in
the plan (§11) and not started, because it needs a Mac.

## Run it

`mobile.bat` in the repository root is the one step:

```
mobile.bat          build, install on every connected phone, and start it
mobile.bat apk      build only: mobile\android\app\build\outputs\apk\debug\app-debug.apk
mobile.bat open     stage and sync, then open Android Studio
```

Connect the phone over USB with USB debugging on: About phone, tap "Build
number" seven times, then Developer options, USB debugging. It needs Node 22.18
or newer, the Android SDK with platform 36 on `ANDROID_HOME`, and **JDK 21** for
Gradle, because Capacitor 8 does not build on 17. The script uses `JAVA_HOME`
when that is 21 or newer, and otherwise looks in `%USERPROFILE%\.jdks` and in
the runtime Android Studio bundles.

The steps by hand, from `mobile/`, after `npm install` here and at the root:

```
npm run sync                # stamp the version, stage web/, cap sync
npm run typecheck           # the bridge against platform/electron.ts
cd android
gradlew assembleDebug       # the APK
gradlew testDebugUnitTest   # MbrdRouterTest, MbrdNamesTest, MbrdUpdateTest
```

**The APK carries a copy of the site.** `tools/stage-web.mjs` copies `web/` into
`mobile/www/`, and `cap sync` copies that into the Android project. So an edit
shows on the phone only after `mobile.bat` runs again. The staging refuses a
bundle older than its sources, so `npm run build` at the root comes first, and
`mobile.bat` does that.

For a faster loop, point the WebView at `serve.py`: start `server.bat`, then
from `mobile/` run
`npx cap run android --live-reload --host <this PC's LAN IP> --port 6273`.
`MbrdWebViewClient` serves `/__mbrd/*` for the dev server too, so the bridge
still works. `serve.py` sends no CSP, so the policy is checked only in a built
APK. Nobody has tried this on a phone yet.

## How it fits together

| File | Job |
| --- | --- |
| `capacitor.config.json` | App id `com.valjdakosta.mbrd`, `server.hostname: "app"` over https, `minWebViewVersion: 110`, `resolveServiceWorkerRequests: false`, SystemBars `insetsHandling: "disable"` |
| `tools/stage-web.mjs` | `web/` to `www/`, with the desktop's exclusions. Writes `mbrd-files.txt`, `mbrd-csp.json` and the bridge bundle `mbrd-bridge.js` into the Android assets |
| `tools/stamp-version.mjs` | `versionName` is `VERSION` and `versionCode` is `COMMIT_COUNT`, both from `web/assets/js/version.js` |
| `tools/make-icons.mjs` | `npm run icons`: the launcher icons. The output is tracked. The start screen's word is the root's `tools/gen-splash.mjs` |
| `bridge/mbrd-bridge.ts` | `window.mbrdDesktop` for the phone, in `desktop/preload.ts`'s shape |
| `bridge/store.ts`, `files.ts` | The store and the files halves, over `MbrdStore` and `MbrdFiles` |
| `bridge/lifecycle.ts` | What the desktop's main process sends the page: opened files, the pause, Back, the bar colour |
| `bridge/share.ts` | `navigator.share` and download links, which the WebView lacks |
| `bridge/bytes.ts`, `native.ts`, `boot.ts` | The page half of the byte channel, plugin calls and events, and the boot object |
| `android/.../BoardActivity.java` | Registers the plugins, asks for the storage grant on Android 10 and older, and owns the insets, the bar colour, full screen in landscape, Back and incoming intents |
| `android/.../MbrdShell.java` | Injects the bridge and installs the routing. Startup notes, share, the bar colour, incoming files, the pause, the update check |
| `android/.../MbrdSplash.java`, `bridge/splash.ts` | Android 12 and later: the start screen's word moves onto the page's own and the page takes over. The board's dark or light is kept for the next start |
| `android/.../MbrdWebViewClient.java` | Every request to the app origin, for the page and its service worker, with the CSP |
| `android/.../MbrdRouter.java` | Which staged file a path names: the twin of `readPage()` in `desktop/protocol.ts` |
| `android/.../MbrdBytes.java` | The byte channel, page to native (`window.mbrdBytes`) |
| `android/.../MbrdStore.java` | The four stores, one file a key |
| `android/.../MbrdNames.java` | The store's file names, byte for byte the desktop's |
| `android/.../MbrdRoot.java` | Where the boards and the store live for this run |
| `android/.../MbrdFiles.java` | Save, Open, Import, and the files other apps hand in |
| `android/.../MbrdChromeClient.java` | The page's file input: the camera or the phone's photo picker when it asks for pictures |
| `android/.../MbrdHome.java` | The app icon's rows, the recent boards in the share sheet, and when they and the widgets are drawn |
| `android/.../MbrdWidget.java`, `MbrdWidgetPick.java` | The home screen widget, and the question of which board it shows |
| `android/.../MbrdUpdate.java` | Release builds only: the update from the releases of `KostaJovanovic/mbrd` |

## The bridge

`bridge/mbrd-bridge.ts` defines `window.mbrdDesktop` with the **same shape as
`desktop/preload.ts`**, at `bridge: 3`. `main.ts` reads that object once and
wires every port from it (`platform/electron.ts`), so the phone runs through the
branch the desktop already has. Two keys are new, `shell: 'capacitor'` and
`platform: 'android'`, for a branch that must not run on a phone.
`tests/mobile-bridge.test.js` holds the two bridges to one shape, as text, in
every `npm test`, and `npm run typecheck` here checks the types.

`MbrdShell.load()` injects the bundle with `addDocumentStartJavaScript`, for the
app origin and the dev server only, before Capacitor loads the first page. So
the bridge exists before any page script runs, as the preload guarantees on the
desktop. Capacitor's own `window.Capacitor` arrives after it, so `native.ts`
looks it up at each call.

The bridge also adds what a WebView lacks:

- **Downloads.** A `blob:` or `data:` link with `download` does nothing in a
  WebView. The bridge catches those clicks, with a capture listener and a
  wrapper on `HTMLAnchorElement.prototype.click` for detached links, and hands
  the bytes to the Save dialog a board uses.
- **`navigator.share`**: text, a link, or one file, through the system share
  sheet.
- **Back.** `BoardActivity` asks `window.__mbrdBack()` first. The page closes its
  top layer: an open menu, then a dialog, then whatever answers Escape, which
  marks the press with `markClosed()` in `util.ts`. With nothing left open, the
  app goes to the background and keeps the board.
- **The pause.** A phone does not close, it pauses and may be killed after. So
  the flush the desktop runs before a close runs on the pause.
- **The clock and the gesture bar.** The page runs under both, and its CSS keeps
  buttons, menus and dialogs clear of them (`--safe-top` and the rest,
  `base.css`). A board fades to paper behind the clock. Dark or light icons
  follow the board, by one bridge call when it changes (`splashScheme`). They
  must not follow the page's background: a flood of those calls made the bars
  flicker. A WebView older than 140 gives the page wrong numbers, so there both
  are bands of their own, black or white by the phone's mode
  (`BoardActivity.setUpInsets`).

## Routing and the CSP

Capacitor's server answers `index.html` for every path with no extension, and
its `RouteProcessor` only ever sees `/index.html`. So `MbrdShell` installs
`MbrdWebViewClient`, which asks `MbrdRouter` for the file. A path ending in `/`
gets `index.html`, a path with no extension tries `<path>.html` first
(`/patch`, `/privacy`), and nothing outside the staged tree is
served. A path with no file is a plain 404, as on the desktop. The staged tree
is `mbrd-files.txt`, so each "does this exist" is a set lookup.

Every answer carries `web/_headers`' Content-Security-Policy, parsed by the
desktop's own `desktop/csp.mts` into the staged `mbrd-csp.json`, with the same
exempt paths. `tests/csp.test.js` holds the staged file against a fresh parse.

No service worker registers while a shell is wired (`main.ts`), and `sw.js` is
not staged. A stale worker's requests still go through the same client:
`MbrdShell` sets it as the service-worker client, and
`resolveServiceWorkerRequests: false` stops Capacitor from replacing it.

## Moving bytes

Capacitor's bridge is JSON, so bytes would cross it as base64: a third larger,
with several copies alive at once. So bytes never use it:

- **Page to native:** `MbrdBytes`, a WebMessageListener the page sees as
  `window.mbrdBytes`. It takes `ArrayBuffer` chunks on a WebView with
  `WEB_MESSAGE_ARRAY_BUFFER`, and base64 chunks otherwise, 4 MB at most. Every
  message gets one acknowledgement, and the page waits for it, so one chunk at
  most is in flight. A store value and a board go to a temp name and are
  renamed at the end, so a cut transfer never replaces a whole file.
- **Native to page:** a plain GET. `/__mbrd/store/<store>/<key>` reads a store
  value, and `/__mbrd/file/<token>` streams a file the plugins handed out. A
  token serves once.

## The store and the permission

The four stores (`kv`, `assets`, `library`, `matte`) are one file a key, as in
`desktop/store.ts`: the same file names (`MbrdNames`), a write to a temp name
and a rename. The page encodes each value with `desktop/format.mts` and native
keeps the bytes as they come, so a store folder copied from a phone reads on the
desktop.

The boards live in `Documents/mbrd/`, so they survive an uninstall and show in
Files. A build with another app id keeps them in `Documents/mbrd TEST/`.

**Android 11 and later ask for nothing.** An app may keep its own files in
Documents, but it sees only the files this install made. A board from before a
reinstall, or copied in from a PC, is left out of a folder's listing:
`exists()` is true for it, `canRead()` is false, and it cannot be replaced,
renamed or deleted. So:

- The store is in the app's private folder, where no old file blocks a name. The
  first run after an update moves it there from `Documents/mbrd/.store/`.
- **Find old boards**, at the foot of the board list (`MbrdBoards.find`), asks
  for the folder in Android's picker and makes each such board this install's
  own. A first run that finds the folder there already says so in a note. The
  earlier versions of those boards in `.autosave/` are not taken over.
- All files access is still in the manifest for whoever allowed it before. They
  see every file, and the button is not shown to them.

**Android 10 and older need the write permission.** Before the bridge loads,
`BoardActivity` shows a screen that says why, with Allow and Not now. With it the
store is in `Documents/mbrd/.store/`. Not now keeps everything in the app's
private folder for that run, a note on the board says where, and the next start
asks again. The first run with the grant moves the private store across.

## Files

- **Every board is a file in the board folder**, as on the desktop
  (`MbrdBoards`, `desktop/boards.ts`'s five calls and `find`): the board list reads the
  folder, the first thing put on a new board makes its file (an empty board is
  never saved), a rename renames it, and Delete moves it to
  `.trash/` inside the folder, which keeps it 30 days. The autosave writes the
  board on screen to its file a few seconds after an edit and when the app
  pauses, adding only what changed (the `append` target), and the store keeps no
  copy of it: only which file it is and where the view was. **Save as** asks for a
  name and asks again before it replaces a file. **Open** copies a board from
  anywhere into the board folder, `name (2).mbrd` on a clash, except a board
  already there, which opens in place. The website's `.mbrd_trnsfr` is copied
  into the cache instead, and deleted after a day. **Import** copies nothing: each picture,
  clip or document is a token, and its bytes go into the store.
- The page never names a path the plugins did not produce (`checked()` in
  `MbrdFiles`): a `.mbrd` file directly in a board folder and not hidden, so
  never the store, the bin, a subfolder or a picture kept there, or one this
  process handed out.
- **"Open with" and "Share to mbrd"** are in the manifest for boards, pictures,
  clips, sound, PDF and text, `content://` only. A board opens, every other file
  lands as a card at the centre of the view, and a shared link becomes a link
  card. An intent that arrives before the page listens waits for it.
- **A share can go to one board.** The share sheet lists the four boards written
  last (`MbrdHome`, Android 10 and later, with two boards or more). That board
  opens, and the share lands on it. Sharing to mbrd itself lands on the open one.

## The camera, the microphone and the home screen

- **Photos and Camera** in the Files menu are the page's file input, and
  `MbrdChromeClient` opens Android's photo picker or its camera app for them.
  Neither needs a permission. Do not declare `CAMERA`: Android refuses the camera
  app to an app that declares it and was denied.
- **A photo survives the app.** Android often ends an app behind the camera. The
  file's place is kept in `mbrd-home`, and a photo no page is waiting for lands
  on the board.
- **A voice note** asks for the microphone at the first one (`RECORD_AUDIO`).
- **The app icon's rows** are New note, Take photo and Last board. They belong to
  the launcher entry that is on, so `MbrdIcon` has them set again when it changes
  the icon, and every alias in the manifest carries `share_targets.xml`.
- **A widget** keeps its board by file name, and follows a rename. Its picture is
  the `thumbnail.webp` in the board's file. It is drawn again a second after a
  board is written, once the app is no longer in front.

## Native FFmpeg

Not built yet: group N of the task list, held until a test on two phones says
whether `h264_mediacodec` works from a child process. Until then
`native.can()` answers `transcode: false`, and video Optimise runs ffmpeg.wasm,
as the website does on the same phone.

## Security

The threat model is the desktop's. A crafted file that finds an XSS can call
every plugin directly, so every check lives in the Java plugins and none in the
bridge:

- `MbrdFiles`: only paths it produced, and names are flattened.
- `MbrdStore`: the four stores, and names through `MbrdNames`.
- The byte channel: registered for the app origin and the dev server only, and
  every field of a begin message is checked.
- `/_capacitor_file_/` and `/_capacitor_content_/` answer 404, on every host and
  scheme, the live-reload server included. Nothing here uses them, and they
  would give any page script a reader for every file the app can reach.
- Incoming intents: `content://` only, and never a URI on the app's own
  providers. The FileProvider hands out only the share folder and the camera's,
  both in the cache. A row or a widget's intent can come from any app, so it
  names a board in the folder by file name, and which of two things to do.
- No general-purpose Capacitor plugin is installed: `package.json` has
  `@capacitor/android` and `@capacitor/core` and nothing else.

## Releases and updates

`.github/workflows/release.yml` builds the APK on GitHub, beside the desktop
builds, and publishes it in the same release in `KostaJovanovic/mbrd` as
`mbrd-android-<version>.apk`. The Android job
builds the web bundle, runs `npm run sync`, then
`gradlew testReleaseUnitTest assembleRelease` with the release key and the
update feed. Four FFmpeg steps wait for group N and skip until
`mobile/ffmpeg/build-android.sh` exists.

`MbrdUpdate.java` is the updater. It runs only when `BuildConfig.UPDATE_FEED`
holds a URL, and only the workflow sets one (`-PmbrdUpdateFeed`): the GitHub API
address of the latest release here. Copies built before the move read
`KostaJovanovic/mbrd-release`, which gets no new releases. The release holds no
update file. On each return to the app, at most once an hour, the updater reads that answer,
and the panel's "Check for updates" reads it at once. A newer tag than the
installed `versionName` downloads in the background (not under Data Saver on a
metered network), and the sidebar shows an Update row; there is no dialog. The
asset is `mbrd-android-<version>.apk`: the updater checks it against the SHA-256
digest GitHub gives, checks the package name and that the `versionCode` is
higher, and writes it into a `PackageInstaller` session. On Android 12 and later the session sets `USER_ACTION_NOT_REQUIRED`:
the update installs with no confirm screen, and the app closes. When Android
still wants a yes, `MbrdUpdate.InstallStatus` (a receiver that is not exported)
opens the confirm screen. Sessions need `REQUEST_INSTALL_PACKAGES`. Android
checks the signature itself. `MbrdUpdateTest` covers the version comparison.

A Google Play build must not pass the feed, and must drop
`REQUEST_INSTALL_PACKAGES` and `MANAGE_EXTERNAL_STORAGE` from the manifest.

## The release key

The maintainer does this once, before the first release with an APK. The
release workflow signs the APK with the key from the repository secrets.
`build.gradle` signs with it only when `MBRD_KEYSTORE` names the file, so a
local build does not change.

**Never replace the key once a release is out.** Android refuses an update
signed with another key, so a new key strands every installed copy.

1. Make the key with the `keytool` of JDK 21. It asks for a password, then for
   a name, which the certificate shows:

   ```
   keytool -genkeypair -v -keystore mbrd-release.jks -alias mbrd -keyalg RSA -keysize 4096 -validity 36500
   ```

2. Turn the file into one line of base64.

   On Windows, in PowerShell:

   ```
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("$PWD\mbrd-release.jks")) | Set-Content -NoNewline mbrd-release.b64
   ```

   On Linux:

   ```
   base64 -w0 mbrd-release.jks > mbrd-release.b64
   ```

3. Set the secrets on `KostaJovanovic/mbrd`, the source repository,
   where the workflow runs. The second command asks for the password.

   On Windows, in PowerShell:

   ```
   Get-Content -Raw mbrd-release.b64 | gh secret set ANDROID_KEYSTORE_BASE64 -R KostaJovanovic/mbrd
   gh secret set ANDROID_KEYSTORE_PASSWORD -R KostaJovanovic/mbrd
   gh secret set ANDROID_KEY_ALIAS -R KostaJovanovic/mbrd --body mbrd
   ```

   On Linux, the first line is
   `gh secret set ANDROID_KEYSTORE_BASE64 -R KostaJovanovic/mbrd < mbrd-release.b64`.

4. Delete `mbrd-release.b64`. Keep `mbrd-release.jks` and its password offline,
   in two places.

`ANDROID_KEY_PASSWORD` is only for a key with a password of its own.
`keytool` writes a PKCS12 store, which has one password for the store and the
key, so this key needs none.

## Versioning

`tools/stamp-version.mjs` writes `versionName` (the footer's label, such as
`1.0.967`) and `versionCode` (`COMMIT_COUNT`) into `android/app/build.gradle` on
every sync. `COMMIT_COUNT` only grows, which is what Android needs for an
update. The committed `build.gradle` can lag behind, because every sync stamps
it again. Never set either by hand.

## Not done yet

- **A phone.** Everything here builds and its tests pass, but the checks that
  need a person (J8, K7, L6, M6, N0 and O5 in the task list) have not been run.
- **Native FFmpeg** (group N), and with it the LGPL notice in the About sheet.
- Native `matte` and `decode`: the bridge refuses them, and the page takes its
  web path, as on the website.
- A store listing, and iOS.

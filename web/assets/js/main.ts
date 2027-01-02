// Boot: build the viewport, wire every subsystem, restore the session, hand
// out the command set. Init order is load-bearing and tested by
// tests/boot-order.test.js — moving or adding a call means updating that test.
// One of three modules allowed to touch browser globals at import time.

import { el, rafThrottle, wasClosed, itemHashes } from './util.ts';
import { toast } from './notify.ts';
import { initErrors, setBoardProbe, reportCaught } from './errors.ts';
import { setRiskPrompt } from './consent.ts';
// The Electron adapter — window.mbrdDesktop is read only in this file.
import { platform, isDesktop, refForHandle, setPlatform, setUpdateOffer, takeOfferInstall, autoUpdatesOn, setMcpSwitch, setFolderSwitch } from './platform/platform.ts';
import { electronPlatform, electronStore } from './platform/electron.ts';
import type { Bridge } from './platform/electron.ts';
import { webMcpLink } from './platform/webmcp.ts';
import { anyConnected, cloudProviders, shareProvider } from './storage/cloud/cloud.ts';
import { parseShareRef, PROVIDER_IDS } from './storage/cloud/provider.ts';
import type { ShareProvider } from './storage/cloud/provider.ts';
import { syncedNow, syncResumes } from './storage/cloud/sync.ts';
import { sayCloudGone } from './commands/file.ts';
import type { SyncStop } from './storage/cloud/sync.ts';
import { setStoreBackend } from './storage/idb.ts';
import { initOverlays } from './ui/overlays.ts';
import { initLeaveGuard } from './ui/leaving.ts';
import { initTimeline } from './ui/timeline-view.ts';
import { ask } from './ui/dialog.ts';
import { VERSION } from './version.js';
import {
  board, bus, selection, select, byId, together, setAssetNameLookup, setAssetPurge, setClipboardCarry, isMultiSelect,
  ensureTitleCard, isTitleHidden, TITLE_ID, setTitle,
  ensureGhostCards, reseedGhostCards, hasContent, dismissGhosts,
  leaveNotFoundBoard, isContent, markBenchBoard, markGuestBoard, setBoardMode,
  defaultBoardTitle,
  lastCommand, timelinePlaying, levelSwap,
} from './state.ts';
import { freezePrefs } from './prefs.ts';
import { homePath, isPatchPage, isNotFoundPage, isBenchPage, isJoinPage, openingFace, openingShare, openingUpdateCheck } from './page.ts';
import { Viewport, travelMs } from './canvas/viewport.ts';
import { setMissingCheck } from './canvas/item-dom.ts';
import { paintGrid, paintGridOnView } from './canvas/grid.ts';
import { initGrain, paintGrain } from './canvas/grain.ts';
import { initWallpaper } from './ui/wallpaper.ts';
import { initWallpaperPicker } from './ui/wallpaper-picker.ts';
import { initFarLands } from './canvas/farlands.ts';
import { initClean, dealSong } from './ui/clean/clean.ts';
import { initPaper } from './canvas/paper.ts';
import { initMobileFrame } from './canvas/mobile-frame.ts';
import { repaintGround, forgetLookInk } from './canvas/ground.ts';
import { initItems, openItems, resetItems, setUnpack, setRetryPicture, setSpotlessSong } from './canvas/items.ts';
import { resetModels } from './canvas/model.ts';
import { initWeb, joinDump } from './canvas/web.ts';
import { initGhosts } from './canvas/ghosts.ts';
import { initStills } from './canvas/stills.ts';
import { initHires } from './canvas/hires.ts';
import { initInput } from './canvas/input.ts';
import { initChromePinch } from './canvas/chrome-pinch.ts';
import { initPictureShapes } from './canvas/picture-shape.ts';
import { initDrop, importFiles, setImportPrompt, setImportRevealer, noteToFile, retryPicture } from './import/drop.ts';
import { unpackItem } from './import/unpack.ts';
import {
  initStorage, restoreSession, restoreFailed, openFile, autosave, setPrompt, setBoardThumb,
  suspendCache, resetSessionLatches, failHandover, boardSafety, openSharedBoard,
  boardSyncState, combineCloudCopy, pushBoardToCloud, pushShelf, startsSyncing, takeCloudCopy, isRefresh, currentBoardId, adoptFolder, saveBeforeLeaving, compactDocument,
  refreshBoardThumb, boardFolder, standardFolder, changeBoardFolder, setFlushEdits, setShowItems, setUpdateNow, reopenAfterUpdate,
} from './storage/storage.ts';
import { looksLikeMbrd } from './storage/mbrd.ts';
import { boardThumb, CARD_ASPECT } from './ui/snapshot.ts';
import { flushNoteEdit, growNote, keepNoteEdit, setNoteMenu, setNoteOverflow, fitsNote, unfileNote } from './canvas/notes.ts';
import type { NoteEntrance } from './canvas/notes.ts';
import { setMarkdownRenderer, setEmbedEnrich } from './canvas/renderers.ts';
import { enrichEmbed } from './canvas/embed-meta.ts';
import { renderMarkdown } from './ui/markdown.ts';
import { enableMath } from './ui/math.ts';
import { initAssets, getAsset, forgetAssets, putAsset } from './storage/assets.ts';
import type { Asset } from './storage/assets.ts';
import { forgetDisplay } from './canvas/display.ts';
import { initSidebar } from './ui/sidebar.ts';
import { buildPanel, paintPanel } from './ui/panel.ts';
import { armQuality, watchQuality } from './ui/quality.ts';
import { initMenu, isMenuOpen, openAnchored, justDismissed } from './ui/menu.ts';
import { initFencePrompt } from './ui/fence-prompt.ts';
import { initConnChip } from './ui/conn-chip.ts';
import { initSearch } from './ui/search.ts';
import { initColourVision } from './ui/colour-vision.ts';
import { initAppIcon } from './ui/app-icon.ts';
import { initIdle } from './ui/idle.ts';
import { initTv, initTvLink } from './ui/tv.ts';
import { arriveTv } from './tv.ts';
import { TV_ID } from './board-model.ts';
import { initBackfill } from './optimize/backfill.ts';
import { initScaleBar } from './ui/scalebar.ts';
import { initDrawer } from './ui/drawer.ts';
import { initNowPlaying } from './ui/nowplaying.ts';
import { initToolbar } from './ui/toolbar.ts';
import { initPenBar } from './ui/pen-bar.ts';
import { initBoardPath } from './ui/board-path.ts';
import { initPen } from './canvas/pen.ts';
import { initFlyouts } from './ui/flyout.ts';
import { initPalette } from './ui/palette.ts';
import { initStickerWindow } from './ui/sticker-window.ts';
import { flushLook, handAccent, initAppearance, matchPigment, resetLook, setWhimsy, shownLook } from './ui/appearance.ts';
import { setWornLook } from './ui/settings-schema.ts';
import { markShade } from './ui/shade.ts';
import { initFonts } from './ui/fonts.ts';
import { initMobileHeaderEditor, isPanelOpen as isHeaderPanelOpen, closePanel as closeHeaderPanel, styleFeedMasthead } from './ui/mobile-header.ts';
import { initAudio } from './canvas/audio.ts';
import { initFeed, revealInFeed } from './ui/feed.ts';
import { initViewer, openViewer, flushEditor, holdTyping, setRevealInFeed } from './ui/viewer.ts';
import { initDarkroom } from './ui/darkroom.ts';
import { initInventory } from './ui/inventory.ts';
import { initPlaylist } from './ui/playlist.ts';
import { initTour } from './ui/tour.ts';
import { initTourEdit } from './ui/tour-edit.ts';

import { createCommands } from './commands.ts';
import { createViewPerf, initPerfHash } from './perf/view-perf.ts';
import { createBench } from './perf/bench.ts';
import { buildStandardBoard } from './perf/bench-board.ts';
import { initBenchView } from './ui/bench-view.ts';
import { initBoardView, openingView, syncBoardMode, syncMobileBoardBounds } from './ui/board-view.ts';
import { initHud, paintZoom, paintSnap, paintTilt, paintCount } from './ui/hud.ts';
import { initBoardTitle } from './ui/board-title.ts';
import { initBoardActions, resetSave, restartApp } from './ui/board-actions.ts';
import { initWebUpdate } from './ui/web-update.ts';
import { paintUpdateBox } from './ui/update-box.ts';
import { closeSitePage, initSitePages } from './ui/site-page.ts';
import { closeLibrary } from './ui/library.ts';
import { initMcp } from './ui/mcp.ts';
import { boardsArriving, initMoving, leftForNewSite } from './ui/moving.ts';
import { initOutside } from './ui/outside.ts';
import { initWatched } from './ui/watched.ts';
import { initLiveHost, endHosting, joinByLink, leaveHosting, leavingEndsHosting } from './ui/live-host.ts';
import { initComments } from './ui/comments.ts';
import { initTalk } from './ui/talk.ts';
import { guestCommands, startGuest } from './ui/live-guest.ts';

// First: wire the toast overlay so every module below can report errors.
// Until this call, notify.ts forwards to nobody and messages are lost.

initOverlays();

// Every external link confirms before it leaves mbrd.
initLeaveGuard();

// The only read of window.mbrdDesktop. Before anything touches the store —
// a backend swapped after the first read would mix two stores.
const bridge = window.mbrdDesktop;
if (bridge) {
  setPlatform(electronPlatform(bridge));
  setStoreBackend(electronStore(bridge));
  // The shell keeps its own copy of the update switch, for the check it runs
  // before the page is up; sent at every start, this keeps that copy current.
  platform.updates.setAuto(autoUpdatesOn());
  // Shell startup messages (e.g. portable fallback path). Not awaited.
  void bridge.startupNotes()
    .then(note => { if (note) toast(note); })
    .catch(() => {});
}

/** Page type, resolved once. Constants because a navigation replaces the document. */
const isPatch = isPatchPage();
const notFound = isNotFoundPage();
// The benchmark's own boot (#bench): a generated board that belongs to nobody.
const benchPage = isBenchPage();
// Somebody else's board, from their link (ui/live-guest.ts).
const joinPage = isJoinPage();

// Before initSidebar() — no preference writes on the changelog page, and none
// from the benchmark, whose switches must not outlive it.
if (isPatch || benchPage || joinPage) freezePrefs();
// Before anything can write: every writer asks this latch (onboarding.ts).
if (benchPage) markBenchBoard();
if (joinPage) {
  markGuestBoard();
  // A board to look at together is the canvas, on a phone too.
  setBoardMode('desktop');
}

// After initOverlays() so error toasts have a channel. The probe lets errors.ts
// report whether unsaved work exists without importing storage.
initErrors();
setBoardProbe(boardSafety);

// Catch-all: a throw before `started` is assigned leaves #splash covering
// the error toast. This removes it so the failure can be read.
addEventListener('error', () => dismissSplash());

// Non-null: these ids are in index.html's static markup.
const vp = new Viewport(el('viewport')!, el('world')!, el('web-plane'));

// Viewport-only modules, before anything calls into them.
// appearance is injected into createCommands() to keep commands.ts DOM-free;
// the benchmark's screen is built from cmds, so cmds reaches it late.
initBoardView(vp);
initBoardActions(vp);
// The frame profiler, for the benchmark and mbrd.perf.
const viewPerf = createViewPerf(vp);
const cmds = createCommands(vp, {
  resetAppearance: resetLook, setWhimsy,
  bench: { open: () => benchView.open(), board: () => benchView.board(), run: opts => benchView.run(opts) },
});
// Before anything below is wired to them.
if (joinPage) guestCommands(cmds);
const benchView = initBenchView({
  bench: createBench({
    vp, cmds, perf: viewPerf,
    glass: bridge?.bench?.frames ?? null,
    platform: bridge ? (bridge.shell === 'capacitor' ? 'android' : 'desktop') : 'web',
    buildBoard: buildStandardBoard,
  }),
  // Into bench/ in the boards folder where the shell can; a download (or, on
  // an older shell, a save picker) where it cannot.
  save: async (name, json) => {
    if (bridge?.bench) return bridge.bench.save(name, json);
    await platform.files.write({ name }, new Blob([json], { type: 'application/json' }));
    return name;
  },
  standardPage: benchPage,
});

// Native menu maps command names to cmds. Optional chaining guards against an
// older shell naming a command this build removed.
// After start(), as a handed-over file waits: a row pressed on /patch brings
// the board back, and its command must not land on a board a restore replaces.
/** What the menu may still do over the cleaning game, whose board is frozen
 *  (canvas/input.ts holds its keys the same way): leave it, save, or look after the window. */
const OVER_CLEANING = new Set(['new', 'newWindow', 'open', 'save', 'saveAs', 'stayOnTop', 'clickThrough', 'checkUpdates']);
bridge?.onCommand(name => {
  // A link to somebody's shared board, opened in the app.
  if (name.startsWith('#join=')) { void started.then(() => joinByLink(name), () => joinByLink(name)); return; }
  // The board list would lie under the game, so Open goes to the file picker.
  if (cmds.cleanActive() && name === 'library') name = 'open';
  if (cmds.cleanActive() && !OVER_CLEANING.has(name)) return;
  // SAFETY: runtime typeof check before calling.
  const run = (cmds as Record<string, unknown>)[name];
  if (typeof run !== 'function') {
    console.warn('[mbrd] the menu asked for a command that is not here:', name);
    return;
  }
  if (name !== 'patchNotes') closeSitePage();
  // Written on the board, which the list of boards covers.
  if (name === 'addNote') closeLibrary();
  void started.then(() => run(), () => run());
});

initAssets();
// Injected: storage sits above state. Fallback for renameItem() when a name is cleared.
setAssetNameLookup((hash: string) => getAsset(hash)?.name);
// Injected for the same reason: the clipboard's bytes, held from the copy so a
// paste on the next board brings its pictures (clipboard.ts). itemHashes() is
// the walk the packer uses, so no class of reference is left behind.
setClipboardCarry({
  hold: (items, more = []) => {
    const held = new Map<string, Asset>();
    for (const hash of [...items.flatMap(it => itemHashes(it)), ...more]) {
      const asset = getAsset(hash);
      if (asset) held.set(hash, asset);
    }
    return held;
  },
  restore: held => {
    for (const [hash, a] of held) putAsset(hash, a.blob, { mime: a.mime, ext: a.ext, name: a.name });
  },
});
// Which cards name a file the registry does not hold, for the mark that says
// so (canvas/item-dom.ts) - the same itemHashes() walk as the carry above.
// A guest is not sent every file, and none of them is lost.
setMissingCheck(it => !joinPage && itemHashes(it).some(hash => !getAsset(hash)));
// "Show them" from a layer below the viewport (storage/session.ts).
bus.on('reveal', ids => {
  const items = board.items.filter(i => ids.includes(i.id));
  if (!items.length) return;
  select(items.map(i => i.id));
  if (!vp.isMobile) vp.fit(items, 120, travelMs());
});
// Purge seam for emptying the bin — clears both the asset registry and display cache.
setAssetPurge((hashes: Set<string>) => {
  forgetDisplay(hashes);
  return forgetAssets(hashes);
});
// A note written past the sheet limit becomes a .md document — injected
// because making one hashes a file, and canvas/ may not import import/. One
// that outgrew itself mid-sentence opens in the editor, growing out of the note,
// and turns back into it if written back down to fit before the editor closes.
setNoteOverflow(async (id, markdown, open) => {
  const held = open ? holdTyping(open.stay?.host) : null;
  const note = byId(id);
  const was = lastCommand();
  const made = await noteToFile(id, markdown, !!open);
  // The step that made the document, which turning back takes back.
  const turned = lastCommand() === was ? null : lastCommand();
  const back = note && made
    ? { fits: fitsNote, back: (md: string, before: string, into: NoteEntrance) => void unfileNote(made, note, turned, md, before, into) }
    : undefined;
  if (made && open) openViewer(made, { ...open, held, edit: true, note: back, over: open.stay?.go });
  else held?.take();
  return !!made;
});
// Note toolbar menu — injected because canvas/ may not import ui/.
setNoteMenu((anchor, rows, current, pick) => {
  // Second press closes instead of reopening — menu already shut by outside-press.
  if (justDismissed(anchor)) return;
  openAnchored(anchor.getBoundingClientRect(), rows.map(row => ({
    label: row.label,
    swatch: row.swatch,
    check: row.value === current,
    action: () => pick(row.value),
  })), {
    // Label from the button's own aria-label — two buttons share this menu.
    label: anchor.getAttribute('aria-label') || 'Font',
    focus: true,
    // Disambiguates which button owns this menu instance.
    owner: anchor,
  });
});
// Markdown renderer injected into canvas/ (layering: ui/ above canvas/).
setMarkdownRenderer(renderMarkdown);
// Formulas typeset by KaTeX from here on; unwired (a test, the patch page) they stay their TeX.
enableMath();
// The one hook that fetches: a Spotify or YouTube card fills in its title (and
// Spotify's cover) when first played, if it has none. Unwired (a test) this
// never runs and nothing is fetched.
if (!isPatch) setEmbedEnrich(enrichEmbed);
// Before anything reads a quality flag.
armQuality();
// The Debug fold's plain shadows, if this device asked for them.
markShade();
// Panel DOM, before modules that reach into it by id.
buildPanel();
// Before initAppearance so type menus have the board's fonts already.
initFonts(vp);
// Harsh grid marks are drawn (not CSS gradients), so appearance changes must
// flush the resolved colour caches and repaint grid + grain.
initAppearance({
  onChange: () => {
    forgetLookInk(); paintGrid(vp); paintGrain(vp);
  },
});
// The panel was built before the look was read.
setWornLook(shownLook);
paintPanel();
initGrain(vp);
// The pieces at the edges at Softish; follows the look by watching :root.
initWallpaper(vp, { accent: handAccent, match: matchPigment });
initWallpaperPicker(vp);
// Board-edge warning mark.
initFarLands(vp);
initAudio();
// Reseed hints on layout change (layout.ts may not import state.ts).
bus.on('layout', () => { reseedGhostCards(); syncBoardMode(true); paintGrain(vp); });
syncBoardMode();
initSidebar(cmds, vp);
// What the shell's updater says. On the desktop, the update box's. On the phone, a
// sidebar row (after buildPanel(), which built it) and a toast, since the row is
// out of sight there. Only a download's progress ticks are not repeated; any other
// repeat answers Check for updates and must be said.
let saidOffer = '';
platform.updates.onOffer(offer => {
  if (!platform.updates.answersOnPage) { paintUpdateBox(offer); return; }
  // Asked for by a board from a newer mbrd: installed now, rather than offered.
  const installNow = takeOfferInstall(offer);
  if (offer?.state === 'said') {
    if (offer.note) toast(offer.note);
    return;
  }
  setUpdateOffer(offer);
  paintPanel();
  if (installNow) { void cmds.installUpdate(); return; }
  const news = offer ? `${offer.state} ${offer.version}` : '';
  if (offer?.state === 'downloading' && news === saidOffer) return;
  saidOffer = news;
  // 'downloading' is already counting on the row, so it offers no button.
  if (offer?.note) {
    toast(offer.note, offer.state === 'failed' ? 'error' : '',
      offer.state === 'downloading' ? undefined : { label: 'Update', run: () => { void cmds.installUpdate(); } });
  }
});
initMobileHeaderEditor(vp);
initItems(el('world')!, vp);
// Photo cards follow their pictures' shapes, and a print's at Softish.
initPictureShapes();
initWeb(el('web-plane')!, vp);
// The konami-code easter egg (ui/clean/).
initClean(vp);
// Sweeps hint cards on first real content. After initItems so nodes are mounted.
// cmds passed because canvas/ may not import ui/ (whimsy dial on the hint card).
initGhosts(cmds);
initStills(el('world')!, vp);
initHires(el('world')!, vp);
// After initItems + initStills: quality changes remount every card.
watchQuality();
initScaleBar(vp);
// The paper sheet is also a drag control, not just a drawing.
initPaper(vp);
// Mobile sheet and masthead, painted off the same viewport event.
initMobileFrame(vp);
// Feed (masonry wall) and Playlist (audio player), each with own bus wiring.
initFeed(cmds, styleFeedMasthead);
initPlaylist(cmds);
// Full-size viewer. Reads board + assets directly; no viewport needed.
initViewer(cmds);
// Crop + adjustment dials. Same as viewer: opened by id, writes through state.ts.
initDarkroom();
// Inventory (board contents + sizes). Takes vp for the camera.
initInventory(vp);
// Before initInput so arrow/Escape keys have a tour runner to query.
initTour(vp);
// After buildPanel(), which creates the slot this fills.
initTourEdit();
// The pen's live layer, before the pipeline that draws into it.
initPen(vp);
initInput(vp, cmds);
// A pinch begun on the controls over the board, handed to the pipeline above.
initChromePinch(vp.el);
initMenu(vp, cmds);
// Fence prompt after rubber-band selection.
initFencePrompt(vp);
initSearch(vp, revealInFeed);
initColourVision();
// After buildPanel(), which creates the slot this fills.
initAppIcon();
setRevealInFeed(revealInFeed);
// Skipped on /patch: idle fade would hide the only controls on a prose page.
// And on #bench, where a fade landing mid-scenario would be measured.
if (!isPatch && !benchPage) initIdle(vp);
if (!isPatch && !benchPage && !joinPage) initTv(vp);
// Skipped on /patch: backfill writes to the board, which the changelog must not.
// And on #bench: its work in the background would be in every scenario's frames.
if (!isPatch && !benchPage && !joinPage) initBackfill();
initDrawer(vp);
// After initAudio() so the slider shows the stored volume.
initNowPlaying();
// After the player — CSS sibling combinator requires this DOM order.
// Takes cmds: Play frames the board after every step it draws.
initTimeline(cmds);
initDrop(vp);
// Unzip and Open on a card. Injected: canvas/ may not reach import/.
setUnpack(id => { void unpackItem(id); });
// Retry on a picture that came in as a named card, the same way.
setRetryPicture(id => { void retryPicture(id); });
// The song button on the Spotless card, the same way and for the same reason.
setSpotlessSong(id => { void dealSong(id); });
// HUD (zoom cluster, undo/redo, readouts). After buildPanel() and cmds.
initHud(vp, cmds);
// Toolbar: buttons are data-cmd, needs cmds.
initToolbar(cmds);
// The pen's bar, which presses the toolbar's Draw button with it.
initPenBar();
initBoardPath(cmds.leaveTo);
// Flyouts behind toolbar buttons. After toolbar + initMenu().
initFlyouts(cmds);
// The S box reads every menu above, the toolbar and the panel's schema.
initPalette(cmds);
// Sticker pad. After toolbar (which opens it). Needs vp for world-space drop.
initStickerWindow(vp, cmds);
// Connection action chip. Needs vp for screen position of the line.
initConnChip(cmds, vp);
// Board name on masthead + Desktop title card.
initBoardTitle();
// What people say on it, and to each other. Before whatever opens it to others.
initComments(vp, revealInFeed);
initTalk();
// Other people on this board.
if (!isPatch && !notFound && !benchPage && !joinPage) initLiveHost(vp, cmds.leaveTo);
// Injected: ui sits above storage. Clear-everything dialog.
setPrompt(ask);
// Import confirmation. danger: false — opening a file is not destructive.
setImportPrompt(opts => ask({ ...opts, danger: false }));
// The import summary's "Show them": wholly outside the view, then framed.
setImportRevealer({
  offScreen: items => {
    const r = vp.visibleRect();
    return items.every(i => i.x + i.w / 2 < r.x0 || i.x - i.w / 2 > r.x1
      || i.y + i.h / 2 < r.y0 || i.y - i.h / 2 > r.y1);
  },
  show: ids => cmds.zoomToItems(ids),
});
// A merge's receipt flies to the merged block the same way.
setShowItems(ids => cmds.zoomToItems(ids));
// Words being typed go down before their board is filed for another.
setFlushEdits(async () => { flushNoteEdit(); await flushEditor(); });
// A board from a newer mbrd offers Check for updates, which updates at once
// and reopens the board after the restart (reopenAfterUpdate() at start).
setUpdateNow(() => { void cmds.updateNow(); });
// Size ceiling prompt (consent.ts). Three answers: yes / yes-to-all / no.
// Unwired default is allow (deliberate — see consent.ts).
setRiskPrompt(async opts => {
  const answer = await ask({ ...opts, keep: 'Allow all', danger: false });
  return answer === 'go' ? 'go' : answer === 'keep' ? 'all' : 'no';
});
// Board thumbnail — injected because import paths sit below ui/.
setBoardThumb(() => boardThumb(360, CARD_ASPECT));
initStorage();

// View is saved with the board but changes every pan frame. Written immediately,
// announced on a trailing 400ms timer so autosave fires without per-frame snapshots.
let viewSettle = 0;
// Named so the profiler can time the grid separately.
const afterGrid = () => {
  // Inside the profiled listener so the grain repaint lands in restMs.
  paintGrain(vp);
  board.view.pan = { x: vp.pan.x, y: vp.pan.y };
  board.view.zoom = vp.zoom;
  paintZoom();
  clearTimeout(viewSettle);
  // 'view' not 'settings', and not markDirty() — panning is not editing.
  viewSettle = setTimeout(() => bus.emit('view'), 400);
};
vp.onChange(() => {
  // paintGridOnView (not paintGrid): skips repaint when the grid moved less than 1 device px.
  if (!viewPerf.active) { paintGridOnView(vp); afterGrid(); return; }
  const t0 = performance.now();
  paintGridOnView(vp);
  const t1 = performance.now();
  afterGrid();
  viewPerf.sample(t1 - t0, performance.now() - t1);
});

bus.on('settings', key => {
  // Appearance changes invalidate the grid's resolved colour caches.
  if (key === 'appearance') forgetLookInk();
  if (key === 'gridStep' || key === 'mobileColumns') syncBoardMode();
  paintGrid(vp);
  if (key === 'hud') el('hud')!.hidden = !board.settings.hud;
  if (key === 'snap') paintSnap();
  if (key === 'tilt') paintTilt();
});

// Close title-card editor when the card is deselected (Desktop only).
bus.on('selection', () => {
  if (board.layoutMode !== 'mobile' && isHeaderPanelOpen() && !selection.has(TITLE_ID)) {
    closeHeaderPanel();
  }
});
// Sync is-picking class from the flag on every selection event (three exit paths).
bus.on('selection', () => {
  document.documentElement.classList.toggle('is-picking', isMultiSelect());
});
el('pick-done')!.addEventListener('click', () => { if (isMultiSelect()) cmds.toggleMultiSelect(); });
bus.on('items', syncMobileBoardBounds);
bus.on('geom', syncMobileBoardBounds);

// Arriving notes need measuring. Ids are gathered across emits and grown in one
// rAF pass — rafThrottle alone would drop all but the last emit's arrivals.
let toGrow: Set<string> | null = new Set();
const growArrivals = rafThrottle(() => {
  const ids = toGrow;
  toGrow = new Set();
  // Delta names arrivals; null (board load) grows all notes.
  if (ids) {
    for (const id of ids) if (byId(id)?.type === 'note') growNote(id);
  } else {
    for (const it of board.items) if (it.type === 'note') growNote(it.id);
  }
});
bus.on('items', delta => {
  if (delta && delta.added) {
    // null means full sweep — adding more ids changes nothing.
    if (toGrow) for (const id of delta.added) toGrow.add(id);
  } else {
    toGrow = null;
  }
  growArrivals();
});
bus.on('board:load', () => {
  // loadBoard() omits the title card so tests can load exact item sets.
  ensureTitleCard();
  // Same: hints seeded here, not in loadBoard().
  ensureGhostCards();
  // Beside all of it, if this is its time.
  arriveTv();
  // New board may bring its own look — flush resolved colour caches.
  forgetLookInk();
  resetItems();
  openItems();
  // Old board's asset hashes are gone.
  resetModels();
  syncBoardMode();
  // No grow-all: the payloadless 'items' emit after loadBoard() handles it.
  // Coming back out of a child lands where the level was left; going in, or
  // opening anything, frames the board.
  if (levelSwap() === 'out') vp.setView(board.view.pan, board.view.zoom);
  else if (!isRefresh()) openingView();
  el('hud')!.hidden = !board.settings.hud;
  paintSnap();
  paintTilt();
  paintCount();
  // A different board has never been saved. A level of the same file has.
  if (!levelSwap()) resetSave();
});

// While another board is being swapped in, the one on screen is filed already
// and an edit to it would be lost: nothing pressed, typed, pasted or dropped
// reaches it. A dialog the swap itself asks and the strip's Cancel still work.
const SWAP_INPUT = ['pointerdown', 'mousedown', 'click', 'dblclick', 'contextmenu', 'keydown', 'beforeinput', 'cut', 'paste', 'drop'] as const;
const swallow = (e: Event) => {
  if (e.target instanceof Element && e.target.closest('dialog[open], #busy-cancel')) return;
  e.preventDefault();
  e.stopImmediatePropagation();
};
bus.on('board:swap', on => {
  for (const type of SWAP_INPUT) {
    if (on) addEventListener(type, swallow, { capture: true });
    else removeEventListener(type, swallow, { capture: true });
  }
});

/** `mbrd` console handle + `launchQueue` PWA file-handling (not in lib.dom yet). */
declare global {
  // eslint-disable-next-line no-var
  var launchQueue: {
    setConsumer(consumer: (params: { files?: FileSystemFileHandle[] }) => void): void;
  } | undefined;
  interface Window {
    mbrd: typeof handle;
    /** Desktop shell bridge, if present. Only read from this file. */
    mbrdDesktop?: Bridge;
  }
}

// Console handle: board, bus, vp, cmds, selection, perf, debugGrips, joins.
const handle = {
  board, bus, vp, cmds, selection, perf: viewPerf,
  debugGrips: cmds.debugGrips,
  joins: joinDump,
};
window.mbrd = handle;

// URL-armed profiler (#perf) and grip overlay (#grips) — only way in on mobile.
initPerfHash(viewPerf);
if (location.hash.includes('grips')) cmds.debugGrips();

// Flush in-flight note edits + autosave on page close. Latched until start()
// finishes restoreSession() — without that, a close during the IDB read would
// autosave the blank default over the real board and sweep its assets.
// Wired through lifecycle port so the desktop can await the flush before quit.
let sessionReady = false;
const markSessionReady = () => { sessionReady = true; };
const flushEdits = async (staying = false, ending = false) => {
  if (!sessionReady) return true;
  if (staying) keepNoteEdit(); else flushNoteEdit();
  // A document open in the editor, written into the board before the board is.
  await flushEditor();
  if (ending) await endHosting();
  const saved = await saveBeforeLeaving();
  // Going away is the quietest moment there is: see compactDocument().
  await compactDocument().catch(() => {});
  return saved && leavingEndsHosting() ? 'hosting' : saved;
};
platform.lifecycle.onCloseRequested(flushEdits);

// A minute with no edit is the other quiet moment. Armed by a load too, so a
// board opened only to look at still gets its dead bytes dropped.
const QUIET_MS = 60_000;
let quietTimer = 0;
for (const evt of ['items', 'geom', 'item', 'settings', 'board', 'trash', 'board:load'] as const) {
  bus.on(evt, () => {
    clearTimeout(quietTimer);
    quietTimer = window.setTimeout(async () => {
      // The file's picture too, or a board left open shows another computer the
      // picture from when it was opened.
      if (boardFolder() || syncedNow()) await refreshBoardThumb().catch(() => {});
      await compactDocument().catch(() => {});
      // And in Drive, for the lists of the other devices.
      if (syncedNow()) bus.emit('cloud:look');
    }, QUIET_MS);
  });
}

/**
 * Hand a not-found board over to a real one when the user drops content.
 * Restores the stored session first, then re-adds the dropped items on top —
 * without that, autosave would overwrite their board with the blank.
 * Order: detach listener → restore → re-add → resetSessionLatches (last,
 * because it re-enables writes and the board underneath must be real by then).
 */
async function leaveNotFound() {
  bus.off('items', onFirstContent);
  leaveNotFoundBoard();
  // Close composer before board replacement — its card lives outside #world.
  flushNoteEdit();
  history.replaceState(null, '', homePath() + location.search + location.hash);
  // Capture items before restore — restoreSession() replaces board.items and
  // a second drop during the IDB read would be lost without this snapshot.
  const held = board.items;
  const had = await restoreSession();
  const mine = held.filter(isContent);
  if (!had && restoreFailed()) {
    // Their board is in the store and could not be read: nothing may be written
    // over it, so this one stays unsaved, and restoreSession() has said so.
    failHandover();
    dismissGhosts();
    return;
  }
  if (had) {
    // Bypass addItems() — handover is not an undoable edit.
    board.items.push(...mine);
    bus.emit('items', { added: mine.map(i => i.id), removed: [] });
    toast('Moved to your board');
  } else {
    // No stored board — clear the "Not found" title.
    setTitle(defaultBoardTitle());
  }
  dismissGhosts();
  resetSessionLatches();
  // Force-save now — the board has never been on disk and the tab may close.
  autosave().catch(() => {});
}

/** Bound once — removed inside leaveNotFound() to prevent re-entry. */
const onFirstContent = () => {
  if (!hasContent()) return;
  // Must catch: a throw after replaceState() would leave the writer suspended
  // with the address already corrected, silently losing all further edits.
  leaveNotFound().catch(e => {
    failHandover();
    reportCaught(e, 'the move to your own board');
  });
};

/** Settings > Boards folder, as it stands. Again after a change, or after a
 *  picker that was closed, whose row has already moved to what was pressed. */
function showFolder() {
  const folder = boardFolder(), standard = standardFolder();
  if (!folder || !standard) return;
  setFolderSwitch({ folder, standard, set: toStandard => { void changeBoardFolder(toStandard).then(showFolder); } });
  paintPanel();
}

const started = (async function start() {
  // Suspend writes for not-found, patch and bench pages — a board that is not
  // the user's must never autosave over the stored one.
  const notTheirs = notFound || isPatch || benchPage || joinPage;
  if (notTheirs) suspendCache();
  const restored = notTheirs ? false : await restoreSession();
  // On the way to the new address: nothing below may run, and the splash stays up.
  if (!notTheirs && await leftForNewSite()) await new Promise(() => {});
  // Session restored — safe to autosave on close now.
  markSessionReady();
  // The desktop's boards folder: every board a file, moved there on the first
  // start. Not awaited, and every write and shelving waits for it. Before the
  // share link below, which shelves. Does nothing on the web.
  if (!notTheirs) void adoptFolder().then(showFolder);
  // First blank session never calls loadBoard(), so seed the title card here.
  if (isPatch) {
    // Named so the panel's Board tab has something to show.
    setTitle('Patch notes');
  } else if (benchPage) {
    // No hints: the board is generated a moment from now, and loadBoard()
    // would only take them off again. See the benchmark's start below.
    setTitle('Benchmark');
  } else if (joinPage) {
    // Nothing is known of the board, its name included, until they are let in.
    setTitle('A shared board');
  } else if (!restored) {
    // Through setTitle() so both title card and masthead hear it.
    if (notFound) setTitle('Not found');
    ensureTitleCard();
    const ghosts = ensureGhostCards({ notFound });
    arriveTv();
    const seeded = [
      ...(isTitleHidden() ? [] : [TITLE_ID]),
      ...ghosts,
      ...(byId(TV_ID) ? [TV_ID] : []),
    ];
    if (seeded.length) bus.emit('items', { added: seeded, removed: [] });
    // After seeding — mounting cards emits 'items' and would re-enter.
    if (notFound) bus.on('items', onFirstContent);
  }
  // No jump to the newest step here: replaying would re-apply undone steps.
  // Restore the URL-requested lens (e.g. #timeline). After session, before
  // openingView() — mobile reframes the view and an earlier read would be lost.
  const face = notTheirs ? null : openingFace();
  if (face) cmds[face]();
  openingView();
  // Open a ?s= share link. Not awaited — the fetch is a network hop and must
  // not block first paint. A failed fetch leaves the local board intact.
  if (!notTheirs) openIncomingShare();
  // The board from a newer mbrd that an update was asked for, now this is the
  // update. Not awaited, as the share link is not: it reads a file and shelves.
  if (!notTheirs) void reopenAfterUpdate().catch(e => reportCaught(e, 'reopening the board after the update'));
  // After session — needs a real board. Writer is suspended on not-found/patch/bench.
  if (!notTheirs) initCloudSync();
  if (restored) toast('Restored your last board');
  el('hud')!.hidden = !board.settings.hud;
  paintSnap();
  paintTilt();
  repaintGround(vp);
  paintCount();
  vp.apply();
  if (!notTheirs) initTvLink();
  console.log('[mbrd] v' + VERSION + ' ready');
  warnMissingCapabilities();
})();

/** A person away this long may have been at another device: see comeBack(). */
const AWAY_MS = 60_000;
/** From a look at this board's copy to sending the boards that are not on screen. */
const SHELF_AFTER_MS = 5000;

/**
 * Push to cloud on autosave, and look for a newer copy as a board opens and as
 * somebody comes back to it. Stops on any failure (expired token, network,
 * conflict) and tells the user once — retry needs a gesture anyway. Being
 * offline is the exception: it waits for the connection instead.
 * Latch is per-board, cleared on board:load / board:new, and by the gesture:
 * a push that lands (Sync now) or a sign-in (syncResumes() in cloud/sync.ts).
 */
let syncStopped: SyncStop | null = null;

function initCloudSync() {
  // Reset latch when a different board arrives.
  for (const arrival of ['board:load', 'board:new'] as const) {
    bus.on(arrival, () => {
      // A level of the same file is the same board to the cloud.
      if (levelSwap()) return;
      syncStopped = null;
      outClosed = false;
      askLine?.();
      // Re-read sync state for the new board and repaint the panel.
      void boardSyncState().then(() => paintPanel()).catch(() => {});
      look();
    });
  }
  // The question about two copies, up until it is answered or the board goes.
  let askLine: (() => void) | null = null;
  const sayChanged = () => {
    askLine?.();
    askLine = toast('This board was changed on another device, and here too', 'error', {
      label: 'Choose…', stays: true,
      run: () => { askLine = null; void cmds.cloudPush(); },
      gone: () => { askLine = null; },
    });
  };
  // The signed-out line stays until it is closed by hand or an account is back.
  // Closed, it keeps away until the connection ends again or another board opens.
  let outLine: (() => void) | null = null;
  let outClosed = false;
  const saySignedOut = () => {
    if (outLine || outClosed) return;
    outLine = toast('Signed out of Google Drive, so boards are not syncing', '', {
      label: 'Reconnect',
      stays: true,
      // The press is the gesture a sign-in window needs. One given up on brings the line back.
      run: () => { outLine = null; void cmds.connectGdrive().then(() => { if (!anyConnected()) saySignedOut(); }); },
      gone: () => { outLine = null; outClosed = true; },
    });
  };
  for (const provider of cloudProviders()) {
    provider.onChange(connected => {
      if (connected) outLine?.();
      outClosed = false;
      // What waited for the account goes up now, and what is newer comes down.
      if (connected) look(); else saySignedOut();
      // Asked again: another account may not keep this board.
      void boardSyncState().finally(paintPanel);
    });
  }
  // Offline is a wait, not a failure: say it once and push again on `online`.
  // A conflict, or a failure while online, still latches.
  let waiting = false;
  const offline = () => navigator.onLine === false;
  const waitForLine = () => {
    if (waiting) return;
    waiting = true;
    toast('Offline. This board will sync when the connection is back');
    addEventListener('online', () => { waiting = false; look(); }, { once: true });
  };
  // Another device's edits replace cards, so they wait for a drag to end and for
  // whatever is being typed or open over the board.
  let pressed = false, settling = false;
  addEventListener('pointerdown', () => { pressed = true; }, { capture: true, passive: true });
  for (const type of ['pointerup', 'pointercancel'] as const) {
    addEventListener(type, () => { pressed = false; }, { capture: true, passive: true });
  }
  const handsOff = async () => {
    const busy = () => {
      const at = document.activeElement;
      return pressed || !!document.querySelector('dialog[open]') || (at instanceof HTMLElement
        && (at.isContentEditable || at.matches('input:not([type=checkbox], [type=range]), textarea')));
    };
    while (busy()) await new Promise(r => { setTimeout(r, 500); });
  };
  /** `check`: nobody edited, so a board with nothing unsent is only looked up. */
  const push = (check = false) => {
    let at: number | null = null;
    let provider: ShareProvider | null = null;
    const stop = () => { syncStopped = { at, signedIn: !!provider?.signedIn() }; };
    const signedOut = () => { stop(); saySignedOut(); };
    void (async () => {
      const state = await boardSyncState();
      if (!state && !(await startsSyncing())) return;
      // Opening a board offline is no news: its next edit says it.
      if (offline()) { if (!check) waitForLine(); return; }
      at = state?.at ?? null;
      provider = shareProvider(state?.provider ?? PROVIDER_IDS[0]);
      // Logged out on purpose: said only when an edit to a synced board stays here.
      if (!provider?.signedIn() && !provider?.remembered() && (check || !state)) return;
      if (syncStopped) {
        if (!syncResumes(syncStopped, at, !!provider?.signedIn())) return;
        syncStopped = null;
      }
      // No token: expired, or never given in this tab. Stop and say so once.
      if (!provider?.signedIn()) { signedOut(); return; }
      const out = await pushBoardToCloud({ check });
      if (!out || out.ok) {
        // Answered from Sync now, and not from the line itself.
        if (out) askLine?.();
        if (out && !state) paintPanel();
        return;
      }
      if ('gone' in out) { sayCloudGone(); paintPanel(); return; }
      // One at a time, and never under a hand: the pushes meanwhile see the same.
      if (settling) return;
      settling = true;
      try {
        await handsOff();
        if (out.sent && await takeCloudCopy(out.remote)) return;
        if (await combineCloudCopy(out.remote, handsOff)) { push(); return; }
      } finally {
        settling = false;
      }
      // Another board has come up meanwhile, and its own look follows.
      if (await currentBoardId() !== out.remote.boardId) return;
      stop();
      sayChanged();
    })().catch(err => {
      // The line went down mid-push: the same wait as above, not a stop.
      if (offline()) { waitForLine(); return; }
      console.warn('[mbrd] cloud sync stopped:', err);
      // Google stopped taking the sign-in while the push ran.
      if (provider && !provider.signedIn()) { signedOut(); return; }
      stop();
      toast('Cloud sync stopped. Press Sync now to try again', 'error');
    });
  };
  // The other boards wait until this one has had its turn, and for a connection
  // that is not paid for by the megabyte.
  let shelfSoon = 0;
  const sendOthers = () => {
    clearTimeout(shelfSoon);
    shelfSoon = window.setTimeout(() => {
      // SAFETY: not in the DOM types; both keys are only compared, and absent off Chromium.
      const line = (navigator as { connection?: { saveData?: boolean, type?: string } }).connection;
      if (line?.saveData || line?.type === 'cellular') return;
      pushShelf().catch(err => console.warn('[mbrd] the other boards were not sent to the cloud:', err));
    }, SHELF_AFTER_MS);
  };
  bus.on('cloud:shelf', () => paintPanel());
  const look = () => { push(true); sendOthers(); };
  bus.on('autosaved', () => push());
  bus.on('cloud:look', look);
  // Coming back, by whatever says so first: a window left in front on one device
  // while the other was used gets no focus event, only a hand on it again.
  let here = Date.now();
  const comeBack = () => {
    if (document.visibilityState !== 'visible') return;
    const away = Date.now() - here;
    here = Date.now();
    if (away > AWAY_MS) look();
  };
  for (const type of ['focus', 'visibilitychange', 'pointermove', 'pointerdown', 'keydown'] as const) {
    addEventListener(type, comeBack, { capture: true, passive: true });
  }
  look();
}

/**
 * Open the board a ?s= share link names. Clears the param from the URL first
 * (replaceState) so a reload does not re-fetch. No retry — a revoked or
 * deleted link will not improve on a second attempt.
 */
function openIncomingShare(): void {
  const raw = openingShare();
  if (!raw) return;
  void (async () => {
    const ref = parseShareRef(raw);
    if (!ref) {
      toast('That share link is not one this app can read', 'error');
      return;
    }
    try {
      history.replaceState(null, '', homePath() + location.hash);
    } catch (err) {
      // Non-fatal: a reload just re-opens it; openFile() shelves what was there.
      console.warn('[mbrd] could not clear the share link from the address', err);
    }
    await openSharedBoard(ref);
  })().catch(err => reportCaught(err, 'the shared board'));
}

/**
 * Floor check for Safari 16.4+ baseline. Logs degraded features; toasts only
 * for the hard failure (no DecompressionStream = cannot open .mbrd files).
 */
function warnMissingCapabilities() {
  let inflate = false;
  try { inflate = typeof DecompressionStream === 'function' && !!new DecompressionStream('deflate-raw'); }
  catch { inflate = false; }

  const degraded = [];
  if (typeof HTMLDialogElement === 'undefined' ||
      typeof HTMLDialogElement.prototype.showModal !== 'function') degraded.push('modal dialogs');
  if (typeof OffscreenCanvas === 'undefined') degraded.push('image optimisation and thumbnails');
  if (!(window.CSS && CSS.supports && CSS.supports('color', 'color-mix(in srgb, red, blue)'))) degraded.push('the full palette');

  if (!inflate || degraded.length) {
    console.warn('[mbrd] below the supported floor (Safari 16.4+). Unavailable: ' +
      [...(inflate ? [] : ['opening .mbrd files from a newer browser']), ...degraded].join(', ') +
      '. See research/docs/browser-support.md.');
  }
  if (!inflate) {
    toast('This browser can’t open .mbrd files made by a newer one. Update it, or use the latest Safari, Chrome or Firefox.', 'error');
  }
}

/**
 * Remove the boot splash one frame later (rAF) so the board has painted.
 * Timer backs up animationend — a backgrounded tab may never fire it.
 */
function dismissSplash() {
  const splash = el('splash');
  if (!splash) return;
  // #load in the URL holds the splash indefinitely (dev switch for the animation).
  if (location.hash.includes('load')) return;
  requestAnimationFrame(() => {
    splash.classList.add('is-done');
    openItems();
    const drop = () => splash.remove();
    splash.addEventListener('animationend', drop, { once: true });
    setTimeout(drop, 1200);
  });
}
// Both arms: a failed boot still has to dismiss the splash.
started.then(dismissSplash, dismissSplash);
if (!isPatch && !notFound && !benchPage && !joinPage) void started.then(initMoving);
if (joinPage) void started.then(() => startGuest(vp)).catch(e => reportCaught(e, 'joining the board'));
// A join link pasted over the address of an open board changes only its fragment.
// The board keeps its own address until it has been asked about and saved.
else addEventListener('hashchange', e => {
  if (!isJoinPage()) return;
  const link = location.hash;
  history.replaceState(history.state, '', e.oldURL);
  void started.then(() => joinByLink(link), () => joinByLink(link));
});
// The #bench boot builds its board and runs, once the page is up and the
// splash is on its way out - the splash's own fade must not be in a scenario.
if (benchPage) void started.then(() => benchView.boot());
// The patch page's Check for updates, once the board is up. The fragment goes
// first, so a reload, or the web update's own reload, does not check again.
if (openingUpdateCheck()) {
  void started.then(() => {
    history.replaceState(null, '', homePath() + location.search);
    return cmds.checkUpdates();
  }).catch(e => reportCaught(e, 'checking for updates'));
}

// PWA file handler (manifest.json file_handlers). Waits for start() so the
// session restore finishes before the file open — without that the two race.
if ('launchQueue' in window) {
  launchQueue!.setConsumer(async ({ files }) => {
    if (!files?.length) return;
    try {
      await started;
      closeSitePage();
      await openFile(await files[0].getFile(), refForHandle(files[0]));
    } catch (err) { console.warn('[mbrd] launch file:', err); }
  });
}

// Files a shell hands over: a double-click, argv or macOS open-file on the
// desktop, "Open with" and "Share to" on Android. Same wait-for-start rule as
// the PWA path above. A board opens. Everything else lands as cards in the
// middle of the view, as a picked file does in import/drop.ts.
platform.lifecycle.onOpenFiles(files => {
  if (!files.length) return;
  const boardFile = files.find(f => looksLikeMbrd(f.file));
  const content = files.filter(f => !looksLikeMbrd(f.file)).map(f => f.file);
  void (async () => {
    try {
      await started;
      closeSitePage();
      closeLibrary();
      // With a board that did not open, the rest is not put on the one on screen:
      // on Android it was shared to that board by name.
      if (boardFile && !(await openFile(boardFile.file, boardFile.ref))) return;
      if (content.length) await importFiles(content, vp.centreWorld());
    } catch (err) { console.warn('[mbrd] open file:', err); }
  })();
});

// What other programs saved into a card's file, on the desktop.
initOutside();
// And the folders its fences watch. After the start, which finds the board's id.
void started.then(initWatched);

// AI apps, on the desktop. Not from the benchmark, whose board is nobody's.
const mcp = benchPage ? null : bridge?.mcp;
if (mcp) {
  initMcp({ link: mcp, vp, cmds, started });
  const show = ({ on, setup }: { on: boolean, setup: string }) => {
    setMcpSwitch({ on, setup, set: want => { void mcp.allow(want).then(show).catch(e => reportCaught(e, 'the switch for AI apps')); } });
    paintPanel();
  };
  void mcp.state().then(show).catch(e => reportCaught(e, 'the switch for AI apps'));
}
// And on the web, the AI built into the browser, where there is one.
const webMcp = bridge || benchPage || joinPage ? null : webMcpLink();
if (webMcp) initMcp({ link: webMcp, vp, cmds, started });

initSitePages({ flushLook, checkUpdates: () => { void cmds.checkUpdates(); } });

// The phone's Back (Android, or webBack() in platform.ts): close the top layer
// as Escape would, and answer whether anything closed. A synthetic key does not
// close a <dialog>, so its cancel event is sent here; the other layers answer
// the Escape and mark it (markClosed in util.ts).
platform.lifecycle.onBack(() => {
  const dialogs = document.querySelectorAll('dialog[open]');
  const top = dialogs[dialogs.length - 1];
  if (top instanceof HTMLDialogElement && !isMenuOpen()) {
    if (top.dispatchEvent(new Event('cancel', { cancelable: true }))) top.close();
    return true;
  }
  const esc = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true });
  (document.activeElement ?? document.body).dispatchEvent(esc);
  if (wasClosed(esc)) return true;
  // Nothing open: inside a board within another, Back is the board above.
  if (!cmds.canLeaveBoard()) return false;
  void cmds.leaveBoard();
  return true;
});

// A new deploy loads itself at the next quiet moment, the board stored first.
// The apps update through their own updaters instead.
if (!isDesktop()) {
  initWebUpdate({
    restart: opts => (opts?.quiet ? restartApp(opts) : leaveHosting(restartApp)),
    busy: () => !!(cmds.inTour() || cmds.tourEditing() || cmds.cleanActive() || timelinePlaying() || boardsArriving() || together()),
  });
}

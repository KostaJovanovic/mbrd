// View commands: camera, lenses, debug overlays, resets, updates. The only
// command run that takes the Viewport. resetAppearance is injected because
// ui/appearance.ts touches globals at import time.

import { toast } from '../notify.ts';
import { goHome } from '../page.ts';
import {
  board, isContent, isFiltered, select, setSetting, setTagFilter, tagFilter,
  setBoardMode as selectBoardMode,
} from '../state.ts';
import { DEFAULT_SCALE } from '../measure.ts';
import { platform, isDesktop, installNextOffer } from '../platform/platform.ts';
import { checkWebUpdate, updateWebNow } from '../ui/web-update.ts';
import { clearQualityOverrides } from '../quality.ts';
import { drawingEnabled, setDrawingEnabled } from '../canvas/pen.ts';
import { BASE_ZOOM, onNarrowScreen, travelMs } from '../canvas/viewport.ts';
import type { Viewport } from '../canvas/viewport.ts';

/** Every app's download page, never one file, whose name carries its version.
 *  desktop/updates.ts opens the same page. */
export const RELEASES = 'https://github.com/KostaJovanovic/mbrd/releases/latest';
/** Where Report a problem sends somebody, with the details on their clipboard. */
export const ISSUES = 'https://github.com/KostaJovanovic/mbrd/issues/new';
import { togglePlayback } from '../canvas/audio.ts';
import { currentLens, setLens } from '../ui/board-view.ts';
import {
  goToStop, startTour, stepTour, stopTour, tourActive, tourAt, tourLength,
} from '../ui/tour.ts';
import { deleteStop, stopTourEdit, toggleTourEdit, tourEditing } from '../ui/tour-edit.ts';
import { togglePlayerWindow } from '../ui/playlist.ts';
import { openCredits } from '../ui/credits.ts';
import { openSitePage } from '../ui/site-page.ts';
import { openInventory } from '../ui/inventory.ts';
import { removeCustomWallpaper } from '../ui/wallpaper.ts';
import { closeWallpaperPicker, openWallpaperPicker } from '../ui/wallpaper-picker.ts';
import { toggleTimeline } from '../ui/timeline-view.ts';
import { paintZoom, zoomText } from '../ui/hud.ts';
import { ask } from '../ui/dialog.ts';
import { parsePoint } from '../ui/palette-match.ts';
import { reloadBoard, restartApp, scaleFromItem } from '../ui/board-actions.ts';

export type CommandViewport = Viewport;

export interface ViewDeps {
  resetAppearance: () => void;
}

function toCanvas() {
  if (goHome('canvas')) return;
  if (selectBoardMode('desktop')) toast('Back to the canvas');
}

/** Refuse a command the Feed cannot do, with a Switch to canvas button. */
export function canvasOnly(message: string) {
  toast(message, '', { label: 'Switch to canvas', run: toCanvas });
}

// The desktop answers on its title bar; the phone on the page, late, so the
// press is acknowledged at once there.
async function checkUpdates() {
  if (!isDesktop()) return checkWebUpdate();
  const updates = platform.updates;
  if (!updates.answersOnPage) return updates.check();
  toast('Checking for a newer version of mbrd.');
  try {
    await updates.check();
  } catch (err) {
    toast(`mbrd could not check for updates: ${err instanceof Error ? err.message : String(err)}`, 'error');
  }
}

export function viewCommands(vp: CommandViewport, { resetAppearance }: ViewDeps) {
  return {
    // Tag filter: not undoable, not saved.
    tagFilter: () => [...tagFilter],
    hasTagFilter: () => tagFilter.size > 0,
    isTagFiltered: (tag: string) => tagFilter.has(tag),
    toggleTagFilter: (tag: string) => {
      const next = new Set(tagFilter);
      if (!next.delete(tag)) next.add(tag);
      setTagFilter(next);
    },
    clearTagFilter: () => setTagFilter([]),
    filterCounts: () => {
      let shown = 0, all = 0;
      for (const i of board.items) {
        if (!isContent(i)) continue;
        all++;
        if (!isFiltered(i)) shown++;
      }
      return { shown, all };
    },
    selectFiltered: () => {
      if (!tagFilter.size) return;
      const ids = board.items.filter(i => isContent(i) && !isFiltered(i)).map(i => i.id);
      if (!ids.length) { toast('Nothing on the board carries those tags'); return; }
      select(ids);
    },
    canvas: toCanvas,
    // setLens before the mode switch, so entry lands right.
    feed: () => {
      if (goHome('feed')) return;
      if (board.layoutMode === 'mobile') {
        if (currentLens() === 'feed') { selectBoardMode('desktop'); toast('Back to the canvas'); }
        else setLens('feed');
        return;
      }
      setLens('feed');
      selectBoardMode('mobile');
    },
    // A lens on narrow screens, a floating window on wide ones. On a narrow
    // screen it does not toggle out: Canvas is the way back.
    playlist: () => {
      if (goHome('playlist')) return;
      if (onNarrowScreen()) {
        setLens('playlist');
        if (board.layoutMode !== 'mobile') selectBoardMode('mobile');
        return;
      }
      if (board.layoutMode === 'mobile') {
        if (currentLens() === 'playlist') { selectBoardMode('desktop'); toast('Back to the canvas'); }
        else setLens('playlist');
        return;
      }
      togglePlayerWindow();
    },
    // tourStep, tourStop and tourEditStop answer whether they took the press, so
    // input.ts can fall through to nudge or Escape.
    tourStart: () => startTour(),
    tourEdit: () => toggleTourEdit(),
    tourEditStop: () => stopTourEdit(),
    tourEditing: () => tourEditing(),
    tourEditDelete: () => deleteStop(),
    tourStop: () => stopTour(),
    tourStep: (delta: number) => stepTour(delta),
    tourGo: (i: number) => goToStop(i),
    inTour: () => tourActive(),
    tourLength: () => tourLength(),
    tourAt: () => tourAt(), // -1 when idle
    // False when nothing is loaded, so Space falls back to pan.
    playPause: () => togglePlayback(),
    togglePaper: () => setSetting('paperShow', !board.settings.paperShow),
    scaleFromItem,
    resetScale: () => {
      if (board.settings.scale === DEFAULT_SCALE) return;
      setSetting('scale', DEFAULT_SCALE);
      toast('Back to the default size');
    },
    // Title card excluded on Mobile — it is parked off-screen by completeLayout().
    fit: () => vp.fit(
      board.items.filter((i: { type: string }) =>
        board.layoutMode !== 'mobile' || i.type !== 'title'),
      80, travelMs()),
    recenter: () => vp.recenter(travelMs()),
    // To a board point as the readout names it, asked for when not given.
    moveTo: async (x?: number, y?: number) => {
      if (vp.isMobile) { canvasOnly('Moving to a point is a canvas thing'); return; }
      let at = typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)
        ? { x, y } : null;
      if (!at) {
        const here = vp.centreWorld();
        const typed = await ask({
          title: 'Move to',
          body: 'A point on the board as the readout says it: x, then y.',
          go: 'Move',
          field: { value: `${Math.round(here.x)}, ${Math.round(here.y)}` },
        });
        if (typed === null) return;
        at = parsePoint(typed);
        if (!at) { toast('That is not a point. Two numbers: x, then y'); return; }
      }
      vp.centreOn(at, travelMs());
    },
    // 100% without moving. Mobile zoom is the column width.
    zoomActual: () => {
      if (vp.zoomLocked || vp.isMobile) return;
      vp.viewTo(vp.pan, BASE_ZOOM, travelMs());
    },
    /** To this many percent, where the view is. */
    zoomTo: (percent: number) => {
      if (vp.isMobile) return;
      if (vp.zoomLocked) { toast(`Zoom locked at ${zoomText()}`); return; }
      vp.viewTo(vp.pan, percent / 100 * BASE_ZOOM, travelMs());
    },
    // Dev: paint resize grab zones (no ink of their own). Also on mbrd.debugGrips() and #grips URL.
    debugGrips: () => {
      const on = document.documentElement.toggleAttribute('data-debug-grips');
      document.querySelector('[data-cmd="debug-grips"]')?.setAttribute('aria-pressed', String(on));
      return on;
    },
    /** Offer drawing or not, while it is being finished (canvas/pen.ts). */
    debugDrawing: () => {
      const on = !drawingEnabled();
      setDrawingEnabled(on);
      document.querySelector('[data-cmd="debug-drawing"]')?.setAttribute('aria-pressed', String(on));
      toast(on ? 'Drawing on - the Draw button is in the toolbar, or press D' : 'Drawing off');
      return on;
    },
    lockZoom: () => {
      if (vp.isMobile) {
        toast(`Mobile zoom follows the ${board.settings.mobileColumns}-column width`);
        return;
      }
      vp.zoomLocked = !vp.zoomLocked;
      paintZoom(true);
      toast(vp.zoomLocked ? `Zoom locked at ${zoomText()}` : 'Zoom unlocked');
    },
    resetAppearance,
    resetQuality: () => {
      clearQualityOverrides();
      toast('Quality back to the dial');
    },
    reload: reloadBoard,
    restart: () => restartApp(),
    credits: () => openCredits(),
    inventory: () => openInventory(),
    wallpaperChoose: () => openWallpaperPicker(),
    wallpaperChooseStop: () => closeWallpaperPicker(),
    wallpaperRemove: () => removeCustomWallpaper(),
    timeline: () => toggleTimeline(),
    patchNotes: () => openSitePage('patch'),
    // No leaving question (ui/leaving.ts): the button says where it goes.
    getApp: () => { window.open(RELEASES, '_blank', 'noopener,noreferrer'); },
    checkUpdates,
    // Check, download, install and restart with no press between, for a board a
    // newer mbrd saved (reopenAfterUpdate() in storage.ts).
    updateNow: async () => {
      if (!isDesktop()) return updateWebNow();
      if (!platform.updates.answersOnPage) return platform.updates.install();
      installNextOffer();
      return checkUpdates();
    },
  };
}

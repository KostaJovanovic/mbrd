// Dev-only view-frame profiler. Measures paintGrid() vs everything else
// during pan/zoom. `mbrd.perf.on()`, move, `mbrd.perf.report()`.
// Factory to avoid touching browser globals at import time.

import { board } from '../state.ts';
import { cullProfile, viewStats } from '../canvas/items.ts';
import { mobilePerfFlags } from '../canvas/viewport.ts';
import { frameStats, pct } from './frames.ts';
import { copyText } from '../util.ts';

/** Inferred from the factory to avoid a hand-kept duplicate. */
export type ViewPerf = ReturnType<typeof createViewPerf>;

export function createViewPerf(vp: { apply(): void }) {
  let on = false, raf = 0, lastRaf = 0, moved = false;
  // On-screen HUD, built lazily; exists for phones with no console.
  let hud: HTMLDivElement | null = null, hudText: HTMLDivElement | null = null, hudAt = 0;
  let gridMs = 0, restMs = 0, frames = 0, worstFrame = 0;
  // Frame gaps recorded only on moved frames; idle frames are excluded.
  const gaps: number[] = [];
  const CAP = 8000;
  const reset = () => {
    gridMs = restMs = frames = worstFrame = 0; gaps.length = 0; lastRaf = 0; moved = false;
    cullProfile.reset();
  };
  // The beat and the tail counted in it - argued in perf/frames.ts, which the
  // benchmark reads its gaps through as well, so the two never disagree.
  const stats = () => frameStats(gaps);
  // Which run this is, as the address that reproduces it. Derived from the flags,
  // which the console can set too; two set at once get both names and no address.
  const runLabel = () => {
    const off = [
      mobilePerfFlags.legacyVars && 'legacy',
      !mobilePerfFlags.chrome && 'nochrome',
      !mobilePerfFlags.gridPos && 'nogrid',
    ].filter((name): name is string => !!name);
    const runs: Record<string, number> = { legacy: 1, nochrome: 2, nogrid: 3 };
    if (!off.length) return '#perf shipped';
    return off.length === 1 ? `#perf${runs[off[0]]} ${off[0]}` : off.join(' ');
  };

  // The whole reading as one line, carrying the run's address and board, so runs
  // stack and compare.
  const summary = () => {
    const { sorted, median, base, twos, overs, off } = stats();
    if (!gaps.length) return `${runLabel()}: no motion sampled`;
    const m = viewStats();
    const cullAvg = cullProfile.runs ? cullProfile.ms / cullProfile.runs : 0;
    const fullPct = cullProfile.runs ? 100 * cullProfile.fullSyncs / cullProfile.runs : 0;
    const share = (k: number) => (100 * k / gaps.length).toFixed(1) + '%';
    return [
      runLabel(),
      `${board.layoutMode} ${board.items.length} items`,
      `fps ${(1000 / median).toFixed(1)}`,
      `beat ${base.toFixed(1)}ms`,
      `2f ${share(twos)}`,
      `3f+ ${share(overs)}`,
      `offbeat ${share(off)}`,
      `worst ${pct(sorted, 1).toFixed(0)}ms`,
      `n ${gaps.length}`,
      `cull ${cullAvg.toFixed(2)}ms`,
      `full ${fullPct.toFixed(0)}%`,
      `mnt ${m.mounted}`,
      `vid ${m.videos}`,
      `img ${(m.imgBytes / 1048576).toFixed(0)}MB`,
    ].join('  ');
  };


  const showHud = () => {
    if (hud) return;
    hud = document.createElement('div');
    hud.id = 'perf-hud';
    hud.style.cssText =
      'position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:99999;'
      + 'font:600 13px/1.3 ui-monospace,monospace;padding:6px 10px;border-radius:8px;'
      + 'background:rgba(0,0,0,.8);color:#0f0;pointer-events:none;white-space:pre;text-align:center';
    // Two children, because the readout is rewritten often and would destroy a button
    // inside it. `line` is held locally: the copy handler reads it after `hud` may be
    // null.
    const line = document.createElement('div');
    hudText = line;
    line.textContent = 'perf: move the board';
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.textContent = 'copy';
    // The panel is pointer-inert so it cannot catch a board drag; only the button is
    // tappable, 32px for a thumb.
    copy.style.cssText =
      'pointer-events:auto;margin-top:5px;width:100%;min-height:32px;'
      + 'font:inherit;color:inherit;background:rgba(255,255,255,.12);'
      + 'border:1px solid currentColor;border-radius:6px;cursor:pointer';
    copy.addEventListener('click', async () => {
      const text = summary();
      const ok = await copyText(text);
      copy.textContent = ok ? 'copied' : 'select and copy ↓';
      // Nothing could reach the clipboard, so hand over the text instead.
      if (!ok) line.textContent = text;
      setTimeout(() => { copy.textContent = 'copy'; }, 1500);
    });
    hud.append(line, copy);
    document.body.appendChild(hud);
  };
  const hideHud = () => { hud?.remove(); hud = hudText = null; };
  /** Whether it did the work - see the gap it costs, in tick(). */
  const paintHud = (now: number): boolean => {
    // hud and hudText are set and cleared together.
    if (!hud || !hudText || now - hudAt < 250) return false;   // four updates a second is plenty
    // Before stats(), which sorts up to eight thousand numbers.
    if (!gaps.length) return false;
    hudAt = now;
    const { median, base, twos, overs, off } = stats();
    // Further lines: the beat and its tail (`2f` ambiguous, `3f+` lost frames), the
    // cull's per-frame cost with what is mounted and decoded (an iPhone's memory
    // budget), and which run and board this is.
    const cullAvg = cullProfile.runs ? cullProfile.ms / cullProfile.runs : 0;
    const m = viewStats();
    const share = (k: number) => (100 * k / gaps.length).toFixed(1);
    hudText.textContent =
      `${(1000 / median).toFixed(0)} fps   beat ${base.toFixed(1)}ms   n ${gaps.length}\n`
      + `2f ${share(twos)}%   3f+ ${share(overs)}%   offbeat ${share(off)}%\n`
      + `cull ${cullAvg.toFixed(2)}ms   mnt ${m.mounted}  vid ${m.videos}  img ${(m.imgBytes / 1048576).toFixed(0)}MB\n`
      + `${board.layoutMode} ${board.items.length} items   ${runLabel()}`;
    return true;
  };
  // Whether the last frame painted the readout: that gap is skipped, because the
  // profiler's own sort and repaint land in it, worst on slow devices.
  let painted = false;
  const tick = (now: number) => {
    if (!on) return;
    // Only moved frames count; idle rAF intervals are not the question.
    if (lastRaf && moved && !painted) {
      if (gaps.length >= CAP) gaps.shift();
      gaps.push(now - lastRaf);
    }
    lastRaf = now;
    moved = false;
    painted = paintHud(now);
    raf = requestAnimationFrame(tick);
  };
  return {
    get active() { return on; },
    /** @param overlay  false to skip the on-screen readout (console only). */
    on(overlay = true) {
      // Arming an armed profiler only resets the counters, not a second rAF loop.
      const already = on;
      reset(); on = true; cullProfile.on = true;
      if (overlay) showHud();
      if (!already) raf = requestAnimationFrame(tick);
      console.log('[perf] on: pan/zoom continuously, then mbrd.perf.report()');
    },
    off() { on = false; cullProfile.on = false; if (raf) cancelAnimationFrame(raf); raf = 0; hideHud(); console.log('[perf] off'); },
    // The Mobile kill switches, as one call (mobilePerfFlags). The class hides the
    // chrome from CSS; the module skips the writes. Returns the flags, since a phone
    // has no console.
    mobile(patch: Partial<typeof mobilePerfFlags> = {}) {
      Object.assign(mobilePerfFlags, patch);
      document.documentElement.classList.toggle(
        'perf-no-mobile-chrome', !mobilePerfFlags.chrome);
      vp.apply();
      return { ...mobilePerfFlags };
    },
    /** JS timings for one view frame, in ms: grid paint and the rest. */
    sample(grid: number, rest: number) {
      gridMs += grid; restMs += rest; frames++; moved = true;
      const f = grid + rest;
      if (f > worstFrame) worstFrame = f;
    },
    report() {
      if (!gaps.length) { console.log('[perf] no motion sampled. Run mbrd.perf.on(), then pan'); return null; }
      const { sorted, median, base, twos, overs, off } = stats();
      const mem = viewStats();
      const share = (k: number) => +(100 * k / gaps.length).toFixed(1);
      const r = {
        // Which board and which layout, because two runs of this are only
        // comparable if they were the same board in the same mode - and the
        // Mobile work is measured by exactly that comparison.
        boardMode: board.layoutMode,
        items: board.items.length,
        motionFrames: gaps.length,
        fpsMedian: +(1000 / median).toFixed(1),
        fpsP95Low: +(1000 / pct(sorted, 0.95)).toFixed(1),   // the slow tail
        worstFrameGapMs: +pct(sorted, 1).toFixed(1),
        // The tail against this run's beat, not its median: see frameStats().
        beatMs: +base.toFixed(2),
        twoBeatPct: share(twos),
        threePlusBeatPct: share(overs),
        offBeatPct: share(off),   // the beat itself moved: 90Hz is 1.33 of 120
        // The listener's own JS share, for contrast.
        jsGridAvgMs: frames ? +(gridMs / frames).toFixed(3) : null,
        jsRestAvgMs: frames ? +(restMs / frames).toFixed(3) : null,
        jsWorstFrameMs: +worstFrame.toFixed(3),
        // The cull's per-frame cost, and how often a frame fell through to a full sync().
        cullAvgMs: cullProfile.runs ? +(cullProfile.ms / cullProfile.runs).toFixed(3) : null,
        cullFullSyncPct: cullProfile.runs
          ? +(100 * cullProfile.fullSyncs / cullProfile.runs).toFixed(1) : null,
        // What is mounted at report time - the memory budget, not the frame time.
        mountedNodes: mem.mounted,
        liveVideos: mem.videos,
        decodedImgMB: +(mem.imgBytes / 1048576).toFixed(1),
      };
      console.table(r);
      // The same line the HUD's copy button gives.
      console.log(summary());
      return r;
    },
    /** The one-line reading, for a console that would rather have the string. */
    line: () => summary(),
  };
}

// Arm the profiler from the URL, for a phone with no console. The digit picks a
// Mobile kill switch (mobilePerfFlags in canvas/viewport.ts):
//   #perf    what shipped
//   #perf1   the five #viewport custom properties written again
//   #perf2   the Mobile sheet and masthead gone entirely
//   #perf3   the lattice's background-position write skipped
// Re-read on hashchange, so a run switches without a reload and nothing else
// changes. Arming again restarts the counters.
export function initPerfHash(perf: ViewPerf) {
  const armPerf = () => {
    // Anchored: unanchored, #imperfect or a heading anchor would arm it.
    const run = location.hash.match(/^#perf(\d)?$/);
    if (!run) {
      // Put the kill switches back even if the profiler is already inactive:
      // mbrd.perf.off() leaves the flags set. Both calls are no-ops if nothing armed.
      if (perf.active) perf.off();
      perf.mobile({ legacyVars: false, chrome: true, gridPos: true });
      return;
    }
    perf.mobile({
      legacyVars: run[1] === '1',
      chrome: run[1] !== '2',
      gridPos: run[1] !== '3',
    });
    perf.on();
  };
  armPerf();
  addEventListener('hashchange', armPerf);
}

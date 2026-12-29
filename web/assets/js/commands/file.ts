// File commands: New, Open, Save, Export, Share, pictures, cloud sync and the
// optimizer. No Viewport. Session policy lives in ui/board-actions.ts.

import { busy, toast } from '../notify.ts';
import { copyText, formatBytes } from '../util.ts';
import { sha256 } from '../crypto.ts';
import {
  board, cleanBoardTitle, historyDepth, historyState, historyWeight,
} from '../state.ts';
import { ask } from '../ui/dialog.ts';
import { hasContent } from '../onboarding.ts';
import {
  askedTurn, boardSafety, combineCloudCopy, exportBoard, isAbort, lastSaveFailure, newBoard, notKeptYet,
  openBoard, packForShare, pushBoardToCloud, saveBlob, shareBoard,
  startSyncingBoard, stopSyncingBoard, takeCloudCopy, storageBreakdown, storageReport, boardFolder, saveDocument,
  transferAll,
} from '../storage/storage.ts';
import { shareLinkFor } from '../storage/cloud/provider.ts';
import type { CloudFile, ShareProvider } from '../storage/cloud/provider.ts';
import { forgetAllSyncs, keepAll, setKeepAll } from '../storage/cloud/sync.ts';
import { justDismissed, openAnchored } from '../ui/menu.ts';
import { SHARE_SITE } from '../storage/cloud/config.ts';
import { paintPanel } from '../ui/panel.ts';
import { connectCloud } from '../ui/cloud-connect.ts';
import { homePath } from '../page.ts';
import { openLibrary, toggleLibrary } from '../ui/library.ts';
import { exportSize, EXPORT_DEFAULTS } from '../ui/snapshot.ts';
import type { ExportKind } from '../ui/snapshot.ts';
import { askExportOptions } from '../ui/export-options.ts';
import { saveWithCooldown } from '../ui/board-actions.ts';
import { isDesktop, mcpSwitch, platform } from '../platform/platform.ts';
import { exampleBoard } from '../storage/example.ts';
import { flushNoteEdit } from '../canvas/notes.ts';
import { flushEditor } from '../ui/viewer.ts';
import { recentFaults } from '../errors.ts';
import { VERSION } from '../version.js';
import { ISSUES } from './view.ts';
import { startTour } from '../ui/tour.ts';
import { stockFile } from '../ui/wallpaper.ts';
import { exportCanvas } from '../import/canvas-file.ts';

/** A bug report's details. No board content, names or paths: they can be private. */
async function diagnostics(): Promise<string> {
  const { state } = boardSafety();
  const store = isDesktop() ? null : await storageReport().catch(() => null);
  const mb = (n: number | null | undefined) => (typeof n === 'number' ? formatBytes(n) : '?');
  const faults = recentFaults();
  return [
    `mbrd ${VERSION} (${isDesktop() ? 'app' : 'web'}, ${board.layoutMode} layout)`,
    `browser: ${navigator.userAgent}`,
    `screen: ${screen.width}x${screen.height} @${devicePixelRatio}, window ${innerWidth}x${innerHeight}`,
    `board: ${board.items.length} items, ${historyDepth().undo} undo steps, ${state}`,
    store ? `storage: ${mb(store.used)} of ${mb(store.quota)}, persisted ${store.persisted ?? 'not asked'}` : '',
    lastSaveFailure() ? `last save failure: ${lastSaveFailure()}` : '',
    faults.length ? 'errors:\n' + faults.map(f => '  ' + f).join('\n') : 'errors: none this session',
  ].filter(Boolean).join('\n');
}

/** Named by the rule the .mbrd name follows. */
function boardArtefactName(ext: string): string {
  return `${cleanBoardTitle(board.title) || 'board'}.${ext}`;
}

// An empty board is said before the options box opens, not after.
async function exportPicture(asked: ExportKind | null): Promise<void> {
  if (!exportSize(EXPORT_DEFAULTS)) { toast('There is nothing on the board to save yet'); return; }
  const answer = await askExportOptions(asked);
  if (!answer) return;
  const { kind } = answer;
  const job = busy('Drawing the board');
  try {
    const blob = await answer.file();
    if (!blob) { toast('There is nothing on the board to save yet'); return; }
    await saveBlob(blob, boardArtefactName(kind === 'pdf' ? 'pdf' : kind === 'svg' ? 'svg' : 'jpg'));
    toast(kind === 'pdf' ? 'Saved a PDF of the board' : kind === 'svg' ? 'Saved an SVG of the board'
      : 'Saved a picture of the board');
  } catch (err) {
    if (isAbort(err)) return;
    failed('Could not save the picture', err);
  } finally { job.end(); }
}

// SAFETY: every caller passes a caught value, and no module here throws a literal or rejects with one.
const why = (err: unknown): string => (err as Error).message;

function failed(what: string, err: unknown): void {
  console.error(err);
  toast(`${what}: ${why(err)}`, 'error');
}

/** A synced board whose copy is not in Drive any more: said, never sent again unasked. */
export function sayCloudGone(): void {
  toast('This board was deleted from Google Drive, so it is kept only here now', '',
    { label: 'Put it back', run: () => { void runSync({ start: true }); } });
}

// A conflict (another machine wrote since) is asked about only where the two
// cannot be combined.
async function runSync({ force = false, start = false } = {}): Promise<void> {
  const job = busy('Syncing to Google Drive');
  try {
    const how = { force, onProgress: (done: number, total: number) => job.step(done, total) };
    const out = await (start ? startSyncingBoard(how) : pushBoardToCloud(how));
    // Stopped while this waited its turn: nothing to send it to.
    if (!out) return;
    if (out.ok) {
      toast(out.uploaded
        ? `Synced: ${out.uploaded} new file${out.uploaded === 1 ? '' : 's'} sent`
        : 'Synced, nothing new to send');
      return;
    }
    job.end();
    if ('gone' in out) { sayCloudGone(); return; }
    // Nothing here that is not up there already.
    if (out.sent && await takeCloudCopy(out.remote)) return;
    if (await combineCloudCopy(out.remote, async () => { flushNoteEdit(); await flushEditor(); })) {
      await runSync({ start });
      return;
    }
    const answer = await ask({
      title: 'Which copy do you want to keep?',
      body: `The copy in Google Drive was changed on ${new Date(out.theirs).toLocaleString()} `
        + 'on another device, and this one is different. If you use the Drive copy, this one '
        + 'stays in your boards as a separate board. If you keep this one, it replaces the Drive copy.',
      go: 'Use the Drive copy',
      keep: 'Keep this one',
      cancel: 'Not now',
      danger: false,
    });
    if (answer === 'go') await takeCloudCopy(out.remote, { asked: true });
    if (answer === 'keep') await runSync({ force: true, start });
  } catch (err) {
    failed('Could not sync', err);
  } finally {
    job.end();
    paintPanel();
  }
}

// ~1 min on a typical upstream — warn, but do not refuse.
const HEAVY_SHARE = 100 * 1024 * 1024;

// The viewing copy is offered from this size, and only when it is at most this
// share of the whole: below either, the question costs more than it saves.
const VIEWING_FROM = 20 * 1024 * 1024;
const VIEWING_GAIN = 0.6;

/** The Drive provider, loaded on first use rather than at boot: the cloud
 *  code stays a dynamic import. The one place a provider picker would go. */
async function drive() {
  const { shareProvider } = await import('../storage/cloud/cloud.ts');
  return shareProvider('gdrive');
}

/** Drive, signed in; or null, after saying so. An account this browser had
 *  before is reconnected on the way, with this press. */
async function signedInDrive() {
  const provider = await drive();
  if (provider?.signedIn()) return provider;
  if (provider?.remembered()) return await connectCloud(provider.id) ? provider : null;
  toast('Connect an account first', 'error');
  return null;
}

// A dialog with the link when the clipboard is refused (stale gesture, no
// secure context).
async function handOverLink(link: string): Promise<void> {
  if (await copyText(link)) {
    toast('Link copied. Anyone with it can open this board');
    return;
  }
  const again = await ask({
    title: 'The board is shared',
    body: 'Anyone with this link can open the board, and nobody needs an account.',
    go: 'Copy',
    cancel: 'Close',
    field: { value: link },
  });
  if (again === null) return;
  if (await copyText(link)) toast('Link copied. Anyone with it can open this board');
  else toast('Could not reach the clipboard. The link is in the console', 'error');
}

/** The link to a shared file. In the apps, location is app:// or https://app,
 *  which only this machine can open, so the link names the website (SHARE_SITE). */
function linkTo(provider: string, id: string): string {
  const site = isDesktop() ? new URL(SHARE_SITE) : null;
  return shareLinkFor(site?.origin ?? location.origin, site?.pathname ?? homePath(), { provider, id });
}

const sharedName = (file: CloudFile) => file.name.replace(/\.mbrd$/i, '') || 'Untitled board';

async function stopSharing(provider: ShareProvider, file: CloudFile): Promise<void> {
  const answer = await ask({
    title: `Stop sharing ${sharedName(file)}?`,
    body: 'The link stops working for everybody who has it. The file goes to your '
      + `${provider.label} trash, where it stays for thirty days. A copy somebody `
      + 'already opened is theirs, and stays with them.',
    go: 'Stop sharing',
    cancel: 'Keep it',
    danger: true,
  });
  if (answer !== 'go') return;
  try {
    await provider.store!.trash(file.id);
    toast('That link no longer opens anything');
  } catch (err) {
    failed('Could not stop sharing', err);
  }
}

const NOT_KEPT = 'This board is saved once you add something to it';

// The short-circuit is load-bearing: ask() returns 'cancel' with no document.
async function confirmEmptyExport(): Promise<boolean> {
  if (hasContent()) return true;
  const answer = await ask({
    title: 'There is nothing on this board',
    body: 'The file will still carry the board’s name, its palette and its '
      + 'layout settings, so this is a reasonable way to keep a look for a '
      + 'board you have not made yet. It just will not have anything on it.',
    go: 'Export anyway',
    cancel: 'Cancel',
    danger: false,
  });
  return answer === 'go';
}

/** The example board, its pictures read first. False when it did not open. */
async function openExample(): Promise<boolean> {
  const seed = exampleBoard();
  const pictures = new Map<string, File>();
  const job = busy('Opening the example board');
  try {
    await Promise.all(seed.items.map(async it => {
      if (it.type !== 'image') return;
      // `ex-pink-1-7` is part 7 of the wallpaper photo pink-1.
      const cut = it.id.lastIndexOf('-');
      const file = await stockFile(it.id.slice('ex-'.length, cut), Number(it.id.slice(cut + 1)));
      const hash = await sha256(await file.arrayBuffer());
      pictures.set(hash, file);
      it.asset = { hash };
    }));
  } catch (err) {
    console.warn('[mbrd] the example board did not load:', err);
    toast('The pictures of the example board could not be loaded', 'error');
    return false;
  } finally {
    job.end();
  }
  return newBoard(seed, pictures);
}

export function fileCommands() {
  return {
    new: () => newBoard(),
    newNamed: (title: string) => newBoard({ title: cleanBoardTitle(title) }),
    // The current board goes on the shelf first, as New does.
    exampleBoard: () => openExample(),
    // Help > Take the Tour is the example board's, not this board's.
    appTour: async () => {
      if (await openExample()) requestAnimationFrame(() => { startTour(); });
    },
    open: () => openBoard(),
    // Saved first: installing closes the app.
    installUpdate: async () => {
      await saveDocument().catch(() => false);
      await platform.updates.install();
    },
    library: () => toggleLibrary(),
    // Nothing is sent: the details go on the clipboard for the person to paste.
    reportProblem: async () => {
      const text = await diagnostics();
      console.info('[mbrd] diagnostics:\n' + text);
      const copied = await copyText(text);
      window.open(ISSUES, '_blank', 'noopener,noreferrer');
      toast(copied ? 'The details are copied - paste them into the report'
        : 'The details could not be copied - they are in the console');
    },
    // Whether the board is saved, then where: the folder in the apps, and in a
    // browser how safe its storage is and how full. The sizes by part go to the
    // console.
    boardSafe: async () => {
      if (await notKeptYet()) { toast(NOT_KEPT); return; }
      const { state, detail } = boardSafety();
      const failure = lastSaveFailure();
      const headline = state === 'saved' ? (isDesktop() ? 'Your work is saved' : 'Your work is saved in this browser')
        : state === 'unsaved' ? 'There are changes that are not saved'
          : 'Cannot tell whether the last changes were saved';
      const said = [detail ? `${headline} - ${detail}` : headline];
      if (isDesktop()) {
        const home = boardFolder();
        said.push(home ? `Boards are kept in ${home}` : 'Boards are kept inside the app');
      } else {
        const { persisted, used, quota } = await storageReport();
        // Null until a save has asked for the promise.
        if (state === 'saved' && persisted) said.push('The browser has promised to keep it');
        else if (state === 'saved' && persisted === false) said.push('The browser may clear it to make room, so export a file to be sure');
        if (used != null) said.push(`mbrd uses ${formatBytes(used)}${quota ? ' of ' + formatBytes(quota) : ''}`);
      }
      toast(said.join('. '), state === 'unsaved' ? 'error' : undefined);
      console.info('[mbrd] board safety:', { state, detail, lastSaveFailure: failure || null });
      if (!isDesktop()) console.info('[mbrd] storage:', await storageBreakdown());
    },
    historyState: () => {
      const { undo, redo } = historyDepth();
      const { undo: undoLabel, redo: redoLabel } = historyState();
      toast(`${undo} back, ${redo} forward, holding ${historyWeight()} items.`);
      console.info('[mbrd] history:', { undo, redo, next: { undo: undoLabel, redo: redoLabel },
        weight: historyWeight() });
    },
    copyMcpSetup: async () => {
      const copied = await copyText(mcpSwitch()?.setup ?? '');
      toast(copied ? 'Copied. Paste it into your AI app’s MCP settings' : 'Could not reach the clipboard', copied ? '' : 'error');
    },
    openData: async () => {
      try {
        await platform.files.openData?.();
      } catch (err) {
        failed('Could not open the folder', err);
      }
    },
    // Browser: keep in IDB. Desktop: write the .mbrd file.
    save: async () => {
      if (await notKeptYet()) { toast(NOT_KEPT); return; }
      if (!isDesktop()) { await saveWithCooldown(); return; }
      // Its file first, or a board made a moment ago would ask where to go.
      await saveDocument();
      await exportBoard({ save: true });
    },
    saveAs: async () => { if (await confirmEmptyExport()) await exportBoard({ pickNew: true, save: true }); },
    export: async () => { if (await confirmEmptyExport()) await exportBoard(); },
    exportAs: async () => { if (await confirmEmptyExport()) await exportBoard({ copy: true }); },
    // Hand the .mbrd to the OS share sheet; falls back to Export.
    share: async () => {
      if (!await confirmEmptyExport()) return;
      await shareBoard();
    },
    // Sign-in comes right before the work: browsers block popups without a
    // fresh gesture.
    shareLink: async () => {
      if (!await confirmEmptyExport()) return;
      const provider = await drive();
      if (!provider?.canSignIn()) { toast('Sharing a link is not set up in this build', 'error'); return; }

      if (!provider.signedIn()) {
        if (!provider.remembered()) {
          const go = await ask({
            title: `Sign in to ${provider.label}?`,
            body: `The board is uploaded to your own ${provider.label} and the link `
              + 'points there. It never touches a server of ours, and whoever you send '
              + 'it to needs no account. A sign-in window opens next.',
            go: 'Sign in',
            cancel: 'Cancel',
            danger: false,
          });
          if (go !== 'go') return;
        }
        try {
          await provider.signIn();
        } catch (err) {
          failed('Sign-in failed', err);
          return;
        }
      }

      let packed;
      let viewing = null;
      const packing = busy('Packing the board');
      try {
        packed = await packForShare({ history: true });
        if (packed.blob.size > VIEWING_FROM) viewing = await packForShare({ history: false, viewing: true });
      } catch (err) {
        failed('Could not pack the board', err);
        return;
      } finally { packing.end(); }

      if (viewing && viewing.blob.size <= packed.blob.size * VIEWING_GAIN) {
        const choice = await ask({
          title: 'Send the whole board, or a viewing copy?',
          body: `The whole board is ${formatBytes(packed.blob.size)}. A viewing copy is `
            + `${formatBytes(viewing.blob.size)}: every photograph at screen size, every `
            + 'video as its poster frame, and no bin or history. Whoever opens the link '
            + 'gets that copy as their own board.',
          go: 'Send the viewing copy',
          keep: 'Send the whole board',
          cancel: 'Cancel',
          danger: false,
        });
        if (choice === 'cancel') return;
        if (choice === 'go') packed = viewing;
      }

      if (packed.blob.size > HEAVY_SHARE) {
        const go = await ask({
          title: `That is ${formatBytes(packed.blob.size)} to upload`,
          body: 'Uploading will take a while on a slow connection, and whoever opens '
            + 'the link downloads all of it before they see the board. Optimising the '
            + 'board first (Board contents → Optimize) usually cuts it a long way.',
          go: 'Upload anyway',
          cancel: 'Cancel',
          danger: false,
        });
        if (go !== 'go') return;
      }

      // A retry with the same pack resumes from the last byte that landed.
      let id: string | null = null;
      while (!id) {
        const job = busy(`Uploading to ${provider.label}`);
        try {
          id = await provider.upload(packed.blob, packed.name,
            (sent, total) => job.step(sent, total));
        } catch (err) {
          job.end();
          // Another try would fail the same way.
          if (!provider.signedIn()) {
            failed('The upload stopped', err);
            paintPanel();
            return;
          }
          console.error(err);
          const again = await ask({
            title: 'The upload stopped',
            body: `${why(err)}. What reached ${provider.label} is kept for now, `
              + 'so another try sends only the rest.',
            go: 'Try again',
            cancel: 'Stop',
            danger: false,
          });
          if (again !== 'go') return;
        } finally { job.end(); }
      }
      const link = linkTo(provider.id, id);
      console.info('[mbrd] share link:', link);
      await handOverLink(link);
    },
    sharedLinks: async () => {
      const btn = document.querySelector<HTMLElement>('[data-cmd="shared-links"]');
      // Before any await: the press that closed this menu must not reopen it.
      if (justDismissed(btn)) return;
      const provider = await signedInDrive();
      if (!provider) return;
      const store = provider.store;
      if (!store) { toast(`${provider.label} cannot do that`, 'error'); return; }

      let files: CloudFile[];
      const job = busy(`Asking ${provider.label}`);
      try {
        files = await store.shared();
      } catch (err) {
        failed('Could not list the shared links', err);
        return;
      } finally { job.end(); }
      if (!files.length) { toast(`Nothing is shared from this ${provider.label}`); return; }

      const mid = { left: innerWidth / 2, right: innerWidth / 2, top: innerHeight / 3, bottom: innerHeight / 3 };
      // The row is not on screen when the S box asked.
      openAnchored(btn?.getClientRects().length ? btn.getBoundingClientRect() : mid, files.map(file => ({
        label: `${sharedName(file)} · ${new Date(file.modifiedTime).toLocaleDateString()}`,
        sub: [
          { label: 'Copy link', icon: 'i-link',
            action: () => { void handOverLink(linkTo(provider.id, file.id)); } },
          { label: 'Stop sharing', danger: true, action: () => { void stopSharing(provider, file); } },
        ],
      })), { label: 'Shared links', owner: btn, focus: true });
    },
    connectGdrive: async () => { await connectCloud('gdrive'); },
    cloudSignOut: async () => {
      const provider = await drive();
      if (!provider?.signedIn() && !provider?.remembered()) { toast('No account is connected'); return; }

      const answer = await ask({
        title: `Log out of ${provider.label}?`,
        body: 'Everything already in your Drive stays there, and boards you keep in Drive '
          + 'stay marked as kept. What stops is the sending, until you connect again. '
          + 'This device forgets the sign-in; your Drive account itself is untouched.',
        go: 'Log out',
        cancel: 'Cancel',
        danger: false,
      });
      if (answer !== 'go') return;
      provider.signOut();
      toast(`Logged out of ${provider.label}`);
      paintPanel();
    },
    cloudSync: async () => {
      if (!await confirmEmptyExport()) return;
      if (await signedInDrive()) await runSync({ start: true });
    },
    cloudPush: async () => {
      if (await signedInDrive()) await runSync();
    },
    cloudStop: async () => {
      const answer = await ask({
        title: 'Stop keeping this board in Drive?',
        body: 'The copy already in your Drive stays exactly where it is, and nothing is '
          + 'removed. What stops is the sending: changes from here on stay in this '
          + 'browser until you turn it back on.',
        go: 'Stop syncing',
        cancel: 'Cancel',
        danger: false,
      });
      if (answer !== 'go') return;
      await stopSyncingBoard();
      toast('No longer syncing. The copy in your Drive is untouched');
      paintPanel();
    },
    // Trash every file this app put in Drive. drive.file scope means only
    // mbrd's own files are reachable. Local table cleared after, not before.
    cloudPurge: async () => {
      const provider = await signedInDrive();
      if (!provider) return;
      const store = provider.store;
      if (!store) { toast(`${provider.label} cannot do that`, 'error'); return; }

      const answer = await ask({
        title: `Remove everything from ${provider.label}?`,
        body: 'Every board this app has put in your Drive goes to your Drive trash: the '
          + 'synced copies and the files behind any links you have shared, which stop '
          + 'working. Boards stay on this machine and nothing on screen is touched. '
          + (keepAll() ? 'Keeping all boards in Drive is turned off. ' : '')
          + 'Nothing else in your Drive can be reached: this app only ever sees what it '
          + 'made itself. Trashed files stay recoverable for thirty days.',
        go: 'Remove them',
        cancel: 'Cancel',
        danger: true,
      });
      if (answer !== 'go') return;

      const job = busy(`Clearing ${provider.label}`);
      // Before, or an edit meanwhile sends a board straight back.
      setKeepAll(false);
      try {
        // In turn with the pushes, or one under way puts its board back.
        const gone = await askedTurn(async () => {
          const removed = await store.purge((done, total) => job.step(done, total));
          await forgetAllSyncs();
          return removed;
        });
        toast(gone
          ? `Removed ${gone} item${gone === 1 ? '' : 's'} from ${provider.label}. They are in your Drive trash`
          : `There was nothing of mbrd's in ${provider.label}`);
      } catch (err) {
        // On failure, keep the local table — it is the only way to retry.
        failed('Could not clear your Drive', err);
      } finally {
        job.end();
        paintPanel();
      }
    },
    cloudOpen: () => openLibrary(),
    exportImage: () => exportPicture('image'),
    exportPdf: () => exportPicture('pdf'),
    exportSvg: () => exportPicture('svg'),
    // Asks which of the three first.
    exportMenu: () => exportPicture(null),
    // For Obsidian and other JSON Canvas apps.
    exportCanvas: () => exportCanvas(),
    // Every board, the cut-outs and the settings, for the apps.
    transferAll: () => transferAll(),
    // Dynamic import: the encoder is ~30 MB and loaded only on demand.
    optimize: () => import('../optimize/ui.ts').then(m => m.optimizeBoard()),
    discardOriginals: () => import('../optimize/ui.ts').then(m => m.discardOptimizeOriginals()),
  };
}

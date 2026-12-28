// The folder a fence watches, on the desktop (desktop/watched.ts): its new
// files land in the fence, those from while the board was closed too. One batch
// at a time, and a file counts as taken only once the board is saved with it.

import { applyGeom, baseStep, board, bus, byId, commitGeom, fenceFollowers, isFence, isFurniture, isRider, notUsersBoard, snapshotGeom, timelinePlaying } from '../state.ts';
import type { Item } from '../board-model.ts';
import { itemBounds } from '../geometry.ts';
import type { Bounds } from '../geometry.ts';
import { roomInFence } from '../arrange/fence-room.ts';
import { barHeight } from '../canvas/items.ts';
import { importFiles } from '../import/drop.ts';
import { reportCaught } from '../errors.ts';
import { toast } from '../notify.ts';
import { platform } from '../platform/platform.ts';
import { autosave } from '../storage/session.ts';
import { currentBoardId } from '../storage/storage.ts';
import { serial } from '../util.ts';

/** The folder's name for each fence of the board on screen that watches one. */
const folders = new Map<string, string>();

/** Cut to what a menu row holds. */
export const watchedFolder = (fence: string) => {
  const name = folders.get(fence);
  return name && name.length > 32 ? name.slice(0, 31) + '…' : name ?? null;
};
export const canWatchFolder = (id: string) => !!platform.watched && isFence(byId(id)) && !notUsersBoard();

export async function watchFolder(fence: string): Promise<void> {
  try {
    const name = await platform.watched?.pick(await currentBoardId(), fence);
    if (!name) return;
    folders.set(fence, name);
    toast(`New files in ${name} will land in this fence`);
  } catch (err) {
    reportCaught(err, 'watching a folder');
  }
}

export async function stopWatchingFolder(fence: string): Promise<void> {
  const name = folders.get(fence);
  folders.delete(fence);
  await platform.watched?.stop(await currentBoardId(), fence).catch(err => reportCaught(err, 'the watched folder'));
  toast(`No longer watching ${name}`);
}

const inTurn = serial();

/** Bring in what a fence's folder has. Left waiting while the fence is not on
 *  screen as itself: another board, another level, the Feed, the Timeline. */
const drain = (boardId: string, fence: string) => inTurn(async () => {
  const { watched } = platform;
  const here = async () => boardId === await currentBoardId() && isFence(byId(fence))
    && board.layoutMode !== 'mobile' && !timelinePlaying() && !notUsersBoard();
  while (watched && await here()) {
    const { files, later } = await watched.take(boardId, fence);
    if (files.length && await here()) {
      const at = byId(fence)!;
      // Another board opened as a file landed: its card was saved, and took() never said so.
      const news = files.filter(f => !board.items.some(it => it.meta.origName === f.name && it.meta.mtime === f.lastModified));
      const items = await importFiles(news, { x: at.x, y: at.y });
      if (!(await here())) return;
      settle(fence, items);
      // Not saved, they are taken again next time rather than lost.
      if (!(await autosave())) return;
      await watched.took(boardId, fence, files.map(f => f.name));
    }
    if (!files.length && !later) return;
    if (later) await new Promise(done => setTimeout(done, 1000));
  }
});

/** Put cards that have just landed where there is room in the fence. */
function settle(fence: string, items: Item[]): void {
  const box = byId(fence);
  const cards = items.map(it => byId(it.id)).filter(it => !!it);
  if (!box || !cards.length) return;
  const pad = baseStep(), plate = barHeight(fence);
  const mine = new Set(cards.map(it => it.id));
  const within = new Set(fenceFollowers([fence]));
  const bounds = (list: Item[]) => list.map(it => itemBounds([it])).filter((b): b is Bounds => !!b);
  const others = board.items.filter(it => !mine.has(it.id) && it.id !== fence && !isFurniture(it) && !isRider(it) && !isFence(it));
  const room = {
    x0: box.x - box.w / 2 + pad, x1: box.x + box.w / 2 - pad,
    y0: box.y - box.h / 2 + pad, y1: box.y + box.h / 2 - pad - plate,
  };
  const made = roomInFence(room, bounds(others.filter(it => within.has(it.id))), bounds(others.filter(it => !within.has(it.id))), cards, pad);
  const before = snapshotGeom([fence, ...mine]);
  const [x0, x1, y0, y1] = [made.fence.x0 - pad, made.fence.x1 + pad, made.fence.y0 - pad, made.fence.y1 + pad + plate];
  applyGeom([
    { id: fence, x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 },
    ...cards.map((it, i) => ({ id: it.id, ...made.cards[i] })),
  ]);
  commitGeom('Into the fence', before, [fence, ...mine]);
}

/** Called once by main.ts, once the first board is up. */
export function initWatched(): void {
  const { watched } = platform;
  if (!watched) return;
  watched.onNew(({ board: id, fence }) => { void drain(id, fence).catch(err => reportCaught(err, 'the watched folder')); });
  const start = async () => {
    folders.clear();
    // A board's id is set just after 'board:load', in the same turn (storage.ts).
    await null;
    if (notUsersBoard()) return;
    const id = await currentBoardId();
    const list = await watched.start(id);
    // Another board may be up by now, and it asks for itself.
    if (id !== await currentBoardId()) return;
    for (const { fence, folder } of list) folders.set(fence, folder);
    for (const { fence } of list) await drain(id, fence);
  };
  const begin = () => { void start().catch(err => reportCaught(err, 'the watched folder')); };
  bus.on('board:load', begin);
  begin();
}

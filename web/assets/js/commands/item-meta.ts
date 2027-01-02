// Per-item commands: viewer, note, cover, fit, bare, faded, crop, model axis,
// sticker and note tint, lock, tags, tour stops. Mostly can*/set* pairs for the
// right-click menu. Predicates are deliberately narrower than the model:
// widening a `can*` is a product decision, not a tidy-up.

import { toast } from '../notify.ts';
import {
  addTourStop, board, boardTags, byId, cleanTag, freezeClip, isContent, isFiltered, isLocked, isRider,
  rolledAway, rolledFences,
  itemTags, selection, setItemBare, setItemCover, setItemDemosaiced, setItemFaded, setItemFit,
  setItemUpAxis,
  setItemsLocked, setItemsTagged, setNoteTint, setStickerTint, unstickItems, TAG_MAX, TAGS_PER_ITEM,
  setItemsShut, shuttable, together,
} from '../state.ts';
import { noteTint } from '../canvas/note-model.ts';
import { extOf } from '../util.ts';
import { fileKey, withLift } from '../consent.ts';
import { ask } from '../ui/dialog.ts';
import { defaultUpAxis, meshKind, upAxisIsGuessed } from '../mesh.ts';
import { stickerTint } from '../stickers/catalogue.ts';
import { addFile, derivedFile, getAsset } from '../storage/assets.ts';
import { displayFor, pickCover, pickReplacement, thumbFor } from '../import/drop.ts';
import { demosaic, isRaw } from '../optimize/demosaic.ts';
import { isTurning, rotateModel } from '../canvas/model.ts';
import { nodeFor } from '../canvas/items.ts';
import { frameOnScreen } from '../canvas/poster.ts';
import { canEdit, canView, openViewer, openViewerAmong } from '../ui/viewer.ts';
import { openSwatch } from '../ui/swatch-box.ts';
import { canEditPicture, openDarkroom } from '../ui/darkroom.ts';
import { resetSize } from '../ui/board-actions.ts';
import { canOpenOutside, dragOut, openOutside } from '../ui/outside.ts';
import { isAbort, saveBlob } from '../storage/storage.ts';
import { isDesktop } from '../platform/platform.ts';

/** The selected cards an anchor can go on: not a hint card, and not a rider,
 *  whose position is its host's. The title card is included on purpose. Same
 *  test as setItemsLocked(). */
const lockable = () =>
  board.items.filter(i => selection.has(i.id) && i.type !== 'ghost' && !isRider(i));

/** The selected cards a tag can go on: isContent(), so no fence. Same test as
 *  setItemsTagged(). */
const taggable = () => board.items.filter(i => selection.has(i.id) && isContent(i));

/** Anchor or unanchor the selection, and say which. */
function anchor(on: boolean): void {
  setItemsLocked([...selection], on);
  // Said aloud: the effect is the absence of movement.
  toast(on ? 'Anchored. Drag it to pan the board.' : 'Unanchored');
}

/** Put on every tag typed. One undo step per tag, on purpose. */
function tagAll(ids: string[], typed: string): void {
  for (const raw of typed.split(',')) {
    const tag = cleanTag(raw);
    if (tag) setItemsTagged(ids, tag, true);
  }
}

/** How near two cards' tops must be, in world units, to read as one row. */
const READING_ROW = 160;

export function itemMetaCommands() {
  return {
    // The card's box goes along, so a picture can grow out of it.
    openViewer: (id: string) => {
      if (canView(id)) openViewer(id, { thumb: nodeFor(id)?.getBoundingClientRect() ?? null });
      else void openSwatch(id);
    },
    canViewItem: (id: string) => canView(id) || byId(id)?.type === 'swatch',
    /** Open these N: the viewer on the first in reading order, its steps held to them. */
    viewableSelected: () => [...selection].filter(canView).length,
    openSelection: () => openViewerAmong(selection,
      id => nodeFor(id)?.getBoundingClientRect() ?? null),
    /** Reading order over what is on show (not filtered or rolled away); the
     *  viewer and the Feed both step through it. */
    viewOrder: () => {
      const rolled = rolledFences();
      const top = (i: { y: number, h: number }) => Math.round((i.y + i.h / 2) / READING_ROW);
      return board.items
        .filter(i => isContent(i) && !isFiltered(i) && !rolledAway(i, rolled))
        // World y points up, so the higher row is the larger number.
        .sort((a, b) => top(b) - top(a) || a.x - b.x)
        .map(i => i.id);
    },
    /** A text document in the editor. Open and a double-click only read it; writing is asked for. */
    editDocument: (id: string) => { if (canEdit(id)) openViewer(id, { edit: true }); },
    canEditDocument: (id: string) => canEdit(id),
    canEditNote: (id: string) => byId(id)?.type === 'note',
    // isRider(), not isPinned(): an item still settling can be unstuck too.
    canUnstick: () => board.items.some(i => selection.has(i.id) && isRider(i)),
    canTintSticker: (id: string) => byId(id)?.type === 'sticker',
    stickerTintOf: (id: string) => {
      const it = byId(id);
      return it ? stickerTint(it.meta?.tint, it.meta?.shape) : 1;
    },
    setStickerTint: (id: string, tint: number) => setStickerTint(id, tint),
    // A note with no stored tint draws on the first sheet, so that one is ticked.
    canTintNote: (id: string) => byId(id)?.type === 'note',
    noteTintOf: (id: string) => noteTint(byId(id)?.meta?.tint) || 1,
    setNoteTint: (id: string, tint: number) => setNoteTint(id, tint),
    unstick: () => unstickItems([...selection]),

    // Both counts are over the lockable members, not the whole selection, or a
    // selection holding a hint card would offer Anchor for ever.
    canLock: () => lockable().length > 0,
    lockableCount: () => lockable().length,
    lockedCount: () => lockable().filter(isLocked).length,
    lockSelection: anchor,
    /** The L key: the menu's pair as one press, on the menu's rule - Anchor
     *  until every lockable member is anchored, then Unanchor. */
    toggleAnchor: () => {
      const can = lockable();
      if (can.length) anchor(can.some(i => !isLocked(i)));
    },

    // Locked for other people, which the anchor above is not: theirs to lift, or the owner's.
    // Offered while there are any, and to take off a lock left from such a time.
    canShut: () => together() && shuttable(selection).some(i => !i.meta.lock),
    canUnshut: () => shuttable(selection).some(i => i.meta.lock),
    shutSelection: (on: boolean) => {
      setItemsShut([...selection], on);
      toast(on ? 'Locked for others' : 'Unlocked for others');
    },

    canTag: () => taggable().length > 0,
    boardTags: () => boardTags(),
    // Ticked only when everything taggable carries it, so a press on a partly
    // tagged selection completes it.
    selectionHasTag: (tag: string) => {
      const items = taggable();
      return items.length > 0 && items.every(i => itemTags(i).includes(tag));
    },
    toggleSelectionTag: (tag: string) => {
      const items = taggable();
      const on = !items.every(i => itemTags(i).includes(tag));
      setItemsTagged(items.map(i => i.id), tag, on);
    },
    // Comma separated; cleanTag() strips commas, so the split is unambiguous.
    addTag: async () => {
      const items = taggable();
      if (!items.length) return;
      const typed = await ask({
        title: items.length > 1 ? `Tag ${items.length} items` : 'Add a tag',
        body: 'Separate several with commas.',
        go: 'Add',
        field: { placeholder: 'kitchen, blue', maxLength: TAG_MAX * TAGS_PER_ITEM },
      });
      if (typed) tagAll(items.map(i => i.id), typed);
    },
    tagSelection: (typed: string) => tagAll(taggable().map(i => i.id), typed),
    /** The selection as one tour stop, with a tag's eligibility. */
    addSelectionToTour: () => {
      const items = taggable();
      if (!items.length) return;
      const added = addTourStop(items.map(i => i.id));
      toast(!added ? 'Already on the tour'
        : added > 1 ? `A stop with ${added} cards, added to the tour`
          : 'Added to the tour');
    },
    resetSize,
    // Offered on tracks only (album art). Any card may already wear a cover from
    // an older board, which canClearCover takes off.
    canCoverItem: (id: string) => byId(id)?.type === 'audio',
    // Not a video: its cover is a poster frame the board would only make again.
    canClearCover: (id: string) => {
      const it = byId(id);
      return !!it?.meta?.cover && it.type !== 'video';
    },
    setCover: (id: string) => pickCover(id),
    clearCover: (id: string) => setItemCover(id, null),

    // Fill or fit: only on the grid, off it a card is its picture's shape
    // (fitMode, canvas/renderers.ts). itemFit is the effective one.
    canSetFit: (id: string) => {
      const type = byId(id)?.type;
      return (type === 'image' || type === 'video')
        && !!board.settings.snap && board.layoutMode !== 'mobile';
    },
    itemFit: (id: string) => {
      const own = byId(id)?.meta?.fit;
      if (own === 'cover' || own === 'contain') return own;
      return board.mediaFit === 'contain' ? 'contain' : 'cover';
    },
    setItemFit: (id: string, fit: string) => setItemFit(id, fit),

    // The card, on or off: pictures and models. A note offers Low opacity
    // instead, and sees this row only to get its paper back.
    canSetBare: (id: string) => {
      const it = byId(id);
      if (it?.type === 'note') return it.meta?.bare === true;
      return it?.type === 'image' || it?.type === 'model';
    },
    itemBare: (id: string) => byId(id)?.meta?.bare === true,
    setItemBare: (id: string, bare: boolean) => setItemBare(id, bare),
    canSetFaded: (id: string) => byId(id)?.type === 'note',
    itemFaded: (id: string) => byId(id)?.meta?.faded === true,
    setItemFaded: (id: string, faded: boolean) => setItemFaded(id, faded),

    // The darkroom's own predicate, which excludes animated and vector pictures.
    canEditPicture: (id: string) => canEditPicture(id),
    editPicture: (id: string) => openDarkroom(id),

    // Only the formats whose up axis is a guess (upAxisIsGuessed, mesh.ts).
    canFlipUpAxis: (id: string) => {
      const it = byId(id);
      if (it?.type !== 'model') return false;
      return upAxisIsGuessed(meshKind(getAsset(it.asset?.hash)?.name || it.name || ''));
    },
    flipUpAxis: (id: string) => {
      const it = byId(id);
      if (!it) return;
      const kind = meshKind(getAsset(it.asset?.hash)?.name || it.name || '');
      // Always written, never unset: unset means "whatever this version guesses".
      const now = it.meta?.upAxis === 'z' || it.meta?.upAxis === 'y'
        ? it.meta.upAxis : defaultUpAxis(kind);
      setItemUpAxis(id, now === 'z' ? 'y' : 'z');
      toast(now === 'z' ? 'Read as Y-up' : 'Read as Z-up');
    },
    // A model card is a photograph until asked to turn (canvas/model.ts).
    canRotateModel: (id: string) => byId(id)?.type === 'model' && !isTurning(id),
    rotateModel: (id: string) => {
      rotateModel(id);
      toast('Drag the model to turn it. It settles when you click away.');
    },

    /**
     * Keep the frame on the card and send the clip to the bin. A clip whose
     * source is parked (iOS holds `src` until a tap) has no frame, so its poster
     * (`meta.cover`) is kept. Offered on any clip: the predicate cannot await.
     */
    canKeepFrame: (id: string) => {
      const it = byId(id);
      return it?.type === 'video' && !!it.asset?.hash;
    },
    keepFrame: async (id: string) => {
      const it = byId(id);
      if (it?.type !== 'video') return;
      const v = nodeFor(id)?.querySelector('video');
      const shot = v ? await frameOnScreen(v) : null;
      let hash = '';
      let facts: Record<string, unknown> = {};
      if (shot) {
        const file = derivedFile(shot.blob, 'frame');
        hash = await addFile(file);
        facts = { mime: file.type, ext: extOf(file.name), size: shot.blob.size };
      } else {
        // getAsset() establishes that the cover names bytes this session holds.
        const cover = typeof it.meta?.cover === 'string' ? it.meta.cover : '';
        const asset = cover ? getAsset(cover) : null;
        if (asset) {
          hash = cover;
          facts = { mime: asset.mime, ext: asset.ext, size: asset.size };
        }
      }
      if (!hash) {
        toast('No frame to keep yet - play the clip to the frame you want');
        return;
      }
      if (!freezeClip(id, hash, facts)) return;
      toast('Kept the frame. The clip is in the bin - click it there to put it back.');
    },

    // A card's own file back: saved, or handed to the share sheet.
    canSaveItemFile: (id: string) => !!ownFile(id),
    // Any card that holds a file, whether or not its bytes are here: a card
    // whose file went missing is the one most in need of another.
    canReplaceItemFile: (id: string) => {
      const it = byId(id);
      return !!it?.asset?.hash && it.type !== 'folder';
    },
    replaceItemFile: (id: string) => pickReplacement(id),
    /** Whether the card's own file is gone from here - the menu offers to find it. */
    itemFileMissing: (id: string) => {
      const hash = byId(id)?.asset?.hash;
      return !!hash && !getAsset(hash);
    },
    canSendItemFile: (id: string) => {
      const own = ownFile(id);
      return !!own && canSendFile(asFile(own));
    },
    saveItemFile: async (id: string) => {
      const own = ownFile(id);
      if (!own) return;
      try {
        await saveBlob(own.blob, own.name);
      } catch (err) {
        if (isAbort(err)) return;
        toast(`Could not save ${own.name}: ${err instanceof Error ? err.message : String(err)}`, 'error');
      }
    },
    sendItemFile: async (id: string) => {
      const own = ownFile(id);
      if (!own) return;
      const file = asFile(own);
      if (!canSendFile(file)) return;
      try {
        await navigator.share({ files: [file], title: own.name });
      } catch (err) {
        if (isAbort(err)) return;
        toast(`Could not send ${own.name}: ${err instanceof Error ? err.message : String(err)}`, 'error');
      }
    },

    // The desktop's: the file in another program, or carried out of the window.
    canOpenOutside: (id: string) => canOpenOutside(ownFile(id)),
    openOutside: (id: string) => {
      const own = ownFile(id);
      if (own) void openOutside(id, own);
    },
    dragOut: (ids: readonly string[]) => dragOut(ids.flatMap(id => ownFile(id) ?? [])),

    // Develop a RAW at full size; the importer only develops at half.
    canDemosaic: (id: string) => {
      const it = byId(id);
      return isRaw(it) && it?.meta?.demosaiced !== true && !!rawBytes(it);
    },
    demosaic: async (id: string) => {
      const it = byId(id);
      const asset = rawBytes(it);
      if (!it || !asset || !isRaw(it) || developing.has(id)) return;
      developing.add(id);
      const name = it.name || asset.name || 'this RAW';
      toast(`Demosaicing ${name} - this takes a few seconds`);
      try {
        const made = await withLift(lift => demosaic(asset.blob, lift),
          fileKey({ name, size: asset.size }), `"${name}"`, 'Demosaic', () => null);
        if (!made) return;
        const file = derivedFile(made.blob, 'demosaic');
        const picture = await addFile(file);
        const [thumb, display] = await Promise.all([
          thumbFor(file, made.width).catch(() => null),
          displayFor(file).catch(() => null),
        ]);
        // Deleted, or another board is open: nothing to put it on.
        if (byId(id)?.type !== 'image') return;
        setItemDemosaiced(id, {
          picture, thumb: thumb?.hash, display: display?.hash,
          mime: made.blob.type, size: made.blob.size,
          // The card's file where it holds one already, its stand-in where the
          // RAW is still the file - see setItemDemosaiced().
          asItsFile: !!byId(id)?.meta?.source,
        });
        toast('Demosaiced. Undo puts the picture back.');
      } catch (err) {
        console.warn('[mbrd] could not demosaic', name, err);
        toast('Could not demosaic this RAW - the card keeps the picture it had', 'error');
      } finally {
        developing.delete(id);
      }
    },
  };
}

/** A card's original bytes: meta.source where the card's file is a picture
 *  developed from it, else asset.hash (older boards' RAWs). */
function rawBytes(it: { asset?: { hash?: string } | null, meta?: { source?: unknown } | null } | null | undefined) {
  const source = it?.meta?.source;
  return getAsset(typeof source === 'string' && source ? source : it?.asset?.hash);
}

/** RAW cards being developed now - see demosaic() above. */
const developing = new Set<string>();

/**
 * A card's file as it arrived, or null (a folder card holds a list, not one).
 * The name goes to the OS: cleaned, with the extension of the actual bytes,
 * since an optimised picture's stored name can still say .png over a WebP.
 */
function ownFile(id: string) {
  const it = byId(id);
  if (!it || it.type === 'folder') return null;
  const asset = rawBytes(it);
  if (!asset) return null;
  const fromSource = typeof it.meta?.source === 'string' && !!it.meta.source;
  const given = typeof it.meta?.origName === 'string' && it.meta.origName ? it.meta.origName : '';
  const named = given || asset.name || it.name || 'file';
  const ext = fromSource ? extOf(named) : asset.ext || extOf(named);
  const bare = ext && extOf(named) === ext ? named.slice(0, -(ext.length + 1)) : named;
  // What Windows, macOS and Linux refuse between them, control characters included.
  const stem = [...bare].map(ch => (ch < ' ' || '\\/:*?"<>|'.includes(ch) ? ' ' : ch)).join('')
    .replace(/\s+/g, ' ').trim().slice(0, 120) || 'file';
  return { blob: asset.blob, name: ext ? `${stem}.${ext}` : stem, mime: asset.mime };
}

/** Whether the engine's share sheet takes a file, asked of a real one. Never in
 *  the apps, where Save already is the native dialog. */
const canSendFile = (file: File) =>
  !isDesktop() && typeof navigator !== 'undefined' && !!navigator.canShare?.({ files: [file] });

const asFile = (own: { blob: Blob, name: string, mime: string }) =>
  new File([own.blob], own.name, { type: own.mime || own.blob.type });

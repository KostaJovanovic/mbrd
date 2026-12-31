// An AI app's cards: adding them (laid out where there is room), changing them,
// and the lines between them. A call is checked whole before anything moves, and
// lands as one undo step (asOneStep(), history.ts). ui/mcp.ts calls it.

import {
  addConnections, addItems, anchorQuietly, applyGeom, areConnected, asOneStep, baseStep, board, bus, byId,
  canMakeChild, clearSelection, commitGeom, fenceBox, fenceFollowers, isFence, isJoinEnd, isLocked, isRider, itemTags, lastCommand,
  lowerSelection, newChildBoard, nextFenceName, NOTE_SHEET_MAX, raiseSelection, renameItem, sealRun, select, selection, setFenceRolled,
  setFenceTint, setFontText, setItemAdjust, setItemBare, setItemCover, setItemCrop, setItemFaded, setItemFit, setItemFlip,
  setItemMatte, setItemRotate, setItemsLocked, setItemsTagged, setItemText, setItemUpAxis, setLinkURL, setNoteContent,
  setNoteTint, setSetting, setStickerTint, setSwatchHex, snapshotGeom, toggleConnection, travelling, unstickItems,
  updateConnection,
} from '../state.ts';
import type { Command } from '../state.ts';
import { noteNameOf, together } from '../board-model.ts';
import type { ConnMeta, Item } from '../board-model.ts';
import { clamp, extOf, plural } from '../util.ts';
import { itemBounds, latticeBox, MAX_SIZE, MIN_SIZE, pointInItem } from '../geometry.ts';
import type { Box, Point } from '../geometry.ts';
import { arrange } from '../arrange/arrangements.ts';
import { flattenNoteRich, normalizeNoteRich, NOTE_TINTS } from '../canvas/note-model.ts';
import type { NoteRich } from '../canvas/note-model.ts';
import { flushNoteEdit, growNote } from '../canvas/notes.ts';
import { defaultSize, linkDraft } from '../canvas/renderers.ts';
import { linkTyped } from '../canvas/links.ts';
import { STICKERS } from '../stickers/catalogue.ts';
import { bytesOf } from './editor/markdown.ts';
import { askTurn, DOC_ALONE, DOC_FULL } from '../canvas/shared-text.ts';
import { addFile, getAsset } from '../storage/assets.ts';
import { onThisBoard } from '../storage/storage.ts';
import { applyCover, importFiles, noteToFile, replaceItemFile } from '../import/drop.ts';
import { fitFence } from './board-actions.ts';
import { canEdit } from './viewer.ts';
import { cardOf, facts, isCard, Refusal } from './mcp-read.ts';
import type { McpCall } from '../platform/mcp-tools.ts';

type Files = McpCall['files'];
type Place = { x?: number, y?: number, w?: number, h?: number, rotation?: number };
type NoteStyle = { font?: string, size?: number, align?: string, valign?: string, highlight?: string };
type LineArgs = { label?: string, arrow?: string, style?: string, color?: string, weight?: string };
export type LineTo = LineArgs & { from: string, to: string };

/** Timeline steps an AI made: taking back any other needs a yes. */
export const own = new Set<string>();

/** Steps made in this turn of the browser, and all steps seen: a change that joined
 *  one of those is in somebody's step from before. */
const fresh = new Set<string>();
const seen = new Set<string>();
bus.on('history', () => {
  const step = lastCommand()?.step;
  if (!step || seen.has(step)) return;
  seen.add(step);
  if (!fresh.size) setTimeout(() => fresh.clear());
  fresh.add(step);
});

// A person goes on working while a call reads files, so a step is the AI's only by
// one of these two. Sealed on both sides, or a change of the same thing by the one
// joins the other's step.

/** Everything `work` commits before it waits is the AI's. */
export function byAi<T>(work: () => T): T {
  sealRun();
  fresh.clear();
  try { return work(); } finally {
    for (const step of fresh) own.add(step);
    sealRun();
  }
}

/** What was awaited ended with one commit, and that is the AI's. Called before
 *  anything else is awaited. */
export function claimLast() {
  const step = lastCommand()?.step;
  if (step && fresh.has(step)) own.add(step);
  sealRun();
}

const CARD_KINDS = ['text', 'url', 'hex', 'sticker', 'path', 'document', 'board', 'fence'] as const;

type NewCard = Place & {
  ref?: string, text?: string, url?: string, hex?: string, sticker?: string, path?: string, document?: string,
  board?: boolean, fence?: boolean, contains?: string[], into?: string, name?: string, tint?: number,
  note_style?: NoteStyle, tags?: string[], anchored?: boolean,
};

export type AddArgs = { cards: NewCard[], connections?: LineTo[], near?: Point, layout?: string };

/** A hex colour as swatches store one, or null. */
export const hexOf = (value: string) => (/^#?[0-9a-f]{6}$/i.test(value.trim()) ? `#${value.trim().replace('#', '').toLowerCase()}` : null);

export const lineMeta = (l: LineArgs): ConnMeta => ({
  ...(l.arrow && { dir: ({ none: 'none', to: 'fwd', from: 'back', both: 'both' } as const)[l.arrow] }),
  ...(l.label !== undefined && { label: l.label }),
  // SAFETY: checkArgs() held each of these to the model's own words (tests/mcp.test.js),
  // and connMeta() drops one it does not know.
  ...({ style: l.style, color: l.color, weight: l.weight } as ConnMeta),
});

/** Put lines between cards, and dress those there already. For asOneStep(). */
function joinCards(lines: (LineTo & { a: string, b: string })[]) {
  if (!lines.length) return;
  if (board.settings.web === false) setSetting('web', true);
  addConnections(lines.map(l => [l.a, l.b]));
  for (const l of lines) {
    const meta = lineMeta(l);
    // A line that was there may run the other way, and so its arrow.
    const turned = board.connections.some(c => c[0] === l.b && c[1] === l.a);
    if (turned && meta.dir === 'fwd') meta.dir = 'back';
    else if (turned && meta.dir === 'back') meta.dir = 'fwd';
    updateConnection(l.a, l.b, Object.fromEntries(Object.entries(meta).filter(([, v]) => v !== undefined)));
  }
}

/** A note's words in the note's own model, in the style asked for. */
function noteWords(rich: NoteRich, style: NoteStyle = {}) {
  const run = {
    ...(style.font && { font: style.font }), ...(style.size && { size: style.size }),
    ...(style.highlight && { wash: style.highlight === 'none' ? undefined : style.highlight }),
  };
  return normalizeNoteRich({
    font: style.font ?? rich.font, size: style.size ?? rich.size, valign: style.valign ?? rich.valign,
    blocks: rich.blocks.map(b => ({
      ...b, align: style.align ?? b.align,
      ...(style.highlight && { wash: run.wash }),
      ...(b.runs && { runs: b.runs.map(r => ({ ...r, ...run })) }),
    })),
  });
}

/** Refuses once the person has opened another board while files were read. */
function sameBoard(): () => Promise<void> {
  const same = onThisBoard();
  return async () => { if (!(await same())) throw new Refusal('The person opened another board meanwhile, so this call stopped.'); };
}

const fileName = (name: string) => name.replace(/[\\/:*?"<>|\n]+/g, ' ').trim().slice(0, 80) || 'Document';

/** The text of a card that is a file, as that file. */
function textFile(words: string, name: string) {
  return new File([words], extOf(name) ? fileName(name) : `${fileName(name)}.md`, { type: 'text/plain' });
}

const given = (files: Files, path: string) => {
  const f = files[path];
  if (!f) throw new Refusal(`${path} was not read.`);
  return new File([f.data], f.name);
};

/** The file a new card is made from, or null for one made of words alone. */
function sourceOf(c: NewCard, files: Files): File | null {
  if (c.path !== undefined) return given(files, c.path);
  if (c.document !== undefined) return textFile(c.document, c.name ?? '');
  // Past the sheet's limit a note is a document, as typing one is.
  if (c.text !== undefined && c.text.length > NOTE_SHEET_MAX) return textFile(c.text, c.name ?? noteNameOf(c.text));
  return null;
}

/** What a new card with no file is made from. */
function draftOf(c: NewCard, tint: number): Record<string, unknown> & { w: number, h: number } {
  if (c.text !== undefined) {
    const rich = noteWords(normalizeNoteRich(null, c.text), c.note_style);
    return { type: 'note', name: noteNameOf(c.text), ...defaultSize('note'), meta: { text: flattenNoteRich(rich), rich, tint: c.tint ?? tint } };
  }
  // Both were read once already, by checkNew().
  if (c.url !== undefined) return linkDraft(linkTyped(c.url)!);
  if (c.hex !== undefined) {
    const hex = hexOf(c.hex)!;
    return { type: 'swatch', name: hex.toUpperCase(), ...defaultSize('swatch'), meta: { hex } };
  }
  const shape = STICKERS.find(s => s.name === c.sticker)!;
  return { type: 'sticker', name: shape.name, ...defaultSize('sticker'), meta: { shape: shape.id, tint: c.tint ?? shape.tint } };
}

/** Everything about the new cards that can be wrong, before anything lands. */
function checkNew({ cards, connections = [] }: AddArgs, files: Files) {
  const refs = new Set<string>();
  cards.forEach((c, i) => {
    const at = `cards[${i}]`;
    const kinds = CARD_KINDS.filter(k => c[k] !== undefined && c[k] !== false);
    if (kinds.length !== 1) throw new Refusal(`${at} should have exactly one of: ${CARD_KINDS.join(', ')}.`);
    if (c.ref !== undefined && (refs.has(c.ref) || byId(c.ref))) throw new Refusal(`${at}.ref "${c.ref}" is taken. Each ref has to be its own.`);
    if (c.ref !== undefined) refs.add(c.ref);
    if ((c.x === undefined) !== (c.y === undefined)) throw new Refusal(`${at} needs both x and y, or neither.`);
    if (c.url !== undefined && !linkTyped(c.url)) throw new Refusal(`${at}.url is not a web address.`);
    if (c.hex !== undefined && !hexOf(c.hex)) throw new Refusal(`${at}.hex should look like #c65b3a.`);
    if (c.document !== undefined && !c.name?.trim()) throw new Refusal(`${at} is a document, so it needs a name.`);
    if (c.path !== undefined) given(files, c.path);
    if (c.tint && c.tint > NOTE_TINTS && !c.sticker) throw new Refusal(`${at}.tint should be 1 to ${NOTE_TINTS}.`);
    if (c.into !== undefined && !isFence(cardOf(c.into))) throw new Refusal(`${at}.into is not a fence.`);
    if (c.contains && !c.fence) throw new Refusal(`${at} is not a fence, so it cannot contain cards.`);
    if (c.fence && !c.contains?.length && [c.x, c.y, c.w, c.h].includes(undefined)) {
      throw new Refusal(`${at} is a fence, so it needs "contains", or x, y, w and h.`);
    }
  });
  const known = (id: string, at: string) => {
    if (!refs.has(id) && !byId(id)) throw new Refusal(`${at} "${id}" is neither a ref in this call nor a card on the board.`);
  };
  const held = new Set<string>();
  cards.forEach((c, i) => c.contains?.forEach(id => {
    known(id, `cards[${i}].contains`);
    if (id === c.ref || held.has(id)) throw new Refusal(`"${id}" is in a fence twice.`);
    held.add(id);
  }));
  // A ring of fences has no outermost one.
  for (const c of cards) {
    const above = new Set<string>();
    for (let at = c.ref; at !== undefined;) {
      if (above.has(at)) throw new Refusal(`The fences round "${at}" contain each other.`);
      above.add(at);
      const inner = at;
      at = cards.find(f => f.contains?.includes(inner))?.ref;
    }
  }
  connections.forEach((l, i) => {
    for (const end of ['from', 'to'] as const) {
      known(l[end], `connections[${i}].${end}`);
      const c = cards.find(one => one.ref === l[end]);
      if (c ? c.fence || c.sticker : !joins(cardOf(l[end]))) throw new Refusal(`connections[${i}].${end} "${l[end]}": ${NO_LINE}`);
    }
    if (l.from === l.to) throw new Refusal(`connections[${i}] joins "${l.from}" to itself.`);
  });
}

// The board draws no line to these (centres(), canvas/web.ts).
const joins = (it: Item) => isJoinEnd(it) && !isFence(it) && !isRider(it);
const NO_LINE = 'a line cannot end on a fence, a sticker or a note stuck to another card.';

/** Room for a fence's name above its cards, in grid steps. fitFence() then measures it. */
const PLATE_STEPS = 1.5;

/** One thing the layout places: a card, or a fence with its cards laid out round 0, 0. */
type Block = Box & { parts: { i: number, box: Box }[] };

export async function addCards(args: AddArgs, files: Files, centre: Point) {
  checkNew(args, files);
  const { cards } = args;
  const near = args.near ?? centre;
  const stay = sameBoard();

  // Files first: reading them is the one part that waits, and it answers in cards.
  const made = new Map<number, Item>();
  const missed: string[] = [];
  // Photographs land apart from the rest, so there can be two, and an edit by hand between.
  const landed: Command[] = [];
  const sources = cards.flatMap((c, i) => {
    const file = sourceOf(c, files);
    return file ? [{ i, file }] : [];
  });
  if (sources.length) {
    const off = bus.on('imported', () => { const cmd = lastCommand(); if (cmd) landed.push(cmd); claimLast(); });
    let items: Item[] = [];
    try { await keepingSelection(async () => { items = await importFiles(sources.map(s => s.file), near); }); } finally { off(); }
    await stay();
    for (const { i, file } of sources) {
      // By name, not place: importFiles() lands photographs ahead of the rest.
      const at = items.findIndex(it => it.meta.origName === file.name);
      if (at < 0) missed.push(file.name);
      else made.set(i, items.splice(at, 1)[0]);
    }
  }

  asOneStep(`AI: add ${plural(cards.length, 'card')}`, () => {
    const step = baseStep();
    const snap = !!board.settings.snap;
    const drafts = new Map<number, ReturnType<typeof draftOf>>();
    let notes = board.items.filter(it => it.type === 'note').length;
    cards.forEach((c, i) => {
      if (c.fence || sources.some(s => s.i === i)) return;
      if (!c.board) { drafts.set(i, draftOf(c, notes % NOTE_TINTS + 1)); if (c.text !== undefined) notes++; return; }
      const card = canMakeChild() ? newChildBoard(near) : null;
      if (card) made.set(i, card);
      else missed.push(`${c.name ?? 'the board'}: this board can hold no more boards inside it`);
    });

    // Sizes. A card made from a file keeps its shape when only one side is given.
    const sized = (i: number): Box => {
      const c = cards[i];
      const own = drafts.get(i) ?? made.get(i)!;
      const w = c.w ?? (c.h && made.has(i) ? c.h * own.w / own.h : own.w);
      const h = c.h ?? (c.w && made.has(i) ? c.w * own.h / own.w : own.h);
      return { x: c.x ?? 0, y: c.y ?? 0, w: clamp(w, MIN_SIZE, MAX_SIZE), h: clamp(h, MIN_SIZE, MAX_SIZE), rot: c.rotation ?? made.get(i)?.rot ?? 0 };
    };
    const here = (i: number) => cards[i].fence || drafts.has(i) || made.has(i);
    const index = (ref: string) => cards.findIndex(c => c.ref === ref);
    const spots = new Map<number, Box>();
    const obstacles: Box[] = board.items.filter(it => it.type !== 'ghost' && ![...made.values()].some(m => m.id === it.id));
    const lay = (blocks: Block[], center: Point, name: string, clear: Box[]) =>
      arrange(blocks, { name, center, spacing: board.settings.spacing, cellStep: snap ? step : 0, obstacles: clear });
    const put = (block: Block, at: Point) => {
      const dx = at.x - block.x, dy = at.y - block.y;
      for (const { i, box } of block.parts) spots.set(i, { ...box, x: box.x + dx, y: box.y + dy });
      obstacles.push({ ...block, ...at });
    };
    const isPlaced = (i: number) => cards[i].x !== undefined;
    /** What a card laid out round `at` keeps clear of: not the fences it is in. */
    const besides = (at: Point) => obstacles.filter(o => !('type' in o && o.type === 'fence' && pointInItem(at.x, at.y, o)));

    // A fence of new cards that have no place yet is laid out by itself, then placed as one.
    const loose = (i: number): boolean => !cards[i].contains?.some(id => {
      const at = index(id);
      return at < 0 || isPlaced(at) || !loose(at);
    });
    const blockOf = (i: number): Block => {
      const c = cards[i];
      if (!c.fence) { const box = sized(i); return { ...box, parts: [{ i, box }] }; }
      const inner = (c.contains ?? []).map(index).filter(here).map(blockOf);
      const parts = lay(inner, { x: 0, y: 0 }, 'masonry', []).flatMap((at, k) =>
        inner[k].parts.map(p => ({ i: p.i, box: { ...p.box, x: p.box.x + at.x - inner[k].x, y: p.box.y + at.y - inner[k].y } })));
      const need = fenceBox(null, itemBounds(parts.map(p => p.box)), step);
      const plate = PLATE_STEPS * step;
      const box = need
        ? { x: need.x, y: need.y + plate / 2, w: Math.max(need.w, c.w ?? 0), h: Math.max(need.h + plate, c.h ?? 0) }
        : { x: c.x ?? 0, y: c.y ?? 0, w: c.w ?? MIN_SIZE, h: c.h ?? MIN_SIZE };
      return { ...box, parts: [{ i, box }, ...parts] };
    };

    const inside = new Map<number, number>();
    cards.forEach((c, f) => c.contains?.forEach(id => { if (index(id) >= 0) inside.set(index(id), f); }));
    const outer = cards.map((_, i) => i).filter(i => here(i));
    // Placed by the caller first, then what is laid out keeps clear of it.
    for (const i of outer) if (isPlaced(i) && loose(i)) put(blockOf(i), { x: cards[i].x!, y: cards[i].y! });

    // Innermost first, so a fence round a fence measures the finished one.
    const depth = (i: number): number => (inside.has(i) ? 1 + depth(inside.get(i)!) : 0);
    for (const f of outer.filter(i => cards[i].fence && !loose(i)).sort((a, b) => depth(b) - depth(a))) {
      const members = cards[f].contains!;
      const boxes = () => members.flatMap(id => { const at = index(id); return at < 0 ? byId(id) ?? [] : spots.get(at) ?? []; });
      const rest = members.map(index).filter(i => i >= 0 && here(i) && !spots.has(i)).map(blockOf);
      const round = itemBounds(boxes());
      if (rest.length && round) {
        const mid = { x: (round.x0 + round.x1) / 2, y: (round.y0 + round.y1) / 2 };
        lay(rest, mid, 'masonry', besides(mid)).forEach((at, k) => put(rest[k], at));
      }
      const { x, y, w, h } = cards[f];
      const box = x !== undefined && y !== undefined && w && h ? { x, y, w, h } : fenceBox(null, itemBounds(boxes()), step);
      if (box) { spots.set(f, box); obstacles.push(box); }
    }

    // Into a fence that is there: round its middle, clear of what it holds.
    const grown = new Map<string, Box[]>();
    for (const id of new Set(cards.flatMap(c => c.into ?? []))) {
      const fence = byId(id)!;
      const blocks = outer.filter(i => cards[i].into === id && !spots.has(i) && !inside.has(i)).map(blockOf);
      lay(blocks, fence, 'masonry', besides(fence)).forEach((at, k) => put(blocks[k], at));
      grown.set(id, blocks.map(b => spots.get(b.parts[0].i)!));
    }

    const blocks = outer.filter(i => !spots.has(i) && !inside.has(i)).map(blockOf);
    const own = board.arrangement === 'free' ? 'grid' : board.arrangement;
    lay(blocks, near, args.layout ?? own, obstacles).forEach((at, k) => put(blocks[k], at));

    const fresh = outer.filter(i => !made.has(i) && spots.has(i));

    // The ones that landed already move to their places, before a new note can
    // stick to one where it landed.
    const waiting = [...made].filter(([i]) => spots.has(i));
    const before = snapshotGeom(waiting.map(([, it]) => it.id));
    applyGeom(waiting.map(([i, it]) => {
      const box = spots.get(i)!;
      return { id: it.id, ...box, ...(snap && latticeBox(box, step)) };
    }));
    commitGeom('Place cards', before, waiting.map(([, it]) => it.id));
    for (const [i, it] of waiting) if (cards[i].name?.trim()) renameItem(it.id, cards[i].name);

    // The cards with no file, in the order they were asked for.
    const under = Math.min(0, ...board.items.map(it => it.z || 0)) - 1;
    addItems(fresh.map(i => ({
      ...(cards[i].fence
        ? { type: 'fence', name: nextFenceName(), z: under, meta: cards[i].tint ? { tint: cards[i].tint } : {} }
        : drafts.get(i)),
      ...spots.get(i),
      ...(cards[i].name?.trim() && { name: cards[i].name!.trim() }),
    }))).forEach((it, k) => made.set(fresh[k], it));

    const boxOf =(it: Item) => itemBounds([it]);
    for (const [id, boxes] of grown) {
      const box = fenceBox(boxOf(byId(id)!), itemBounds(boxes), step);
      const was = snapshotGeom([id]);
      if (box) { applyGeom([{ id, ...box }]); commitGeom('Grow fence', was, [id]); }
    }
    for (const [i, it] of made) {
      const c = cards[i];
      if (c.fence && !c.w && !c.h) fitFence(it.id);
      if (it.type === 'note') growNote(it.id);
      for (const tag of c.tags ?? []) setItemsTagged([it.id], tag, true);
    }
    setItemsLocked([...made].filter(([i]) => cards[i].anchored).map(([, it]) => it.id), true);
    // As a drawn fence is, or a press inside would drag it.
    for (const [i, it] of made) if (cards[i].fence) anchorQuietly(it.id);

    const idOf = (ref: string) => (index(ref) < 0 ? ref : made.get(index(ref))?.id ?? '');
    joinCards((args.connections ?? []).map(l => ({ ...l, a: idOf(l.from), b: idOf(l.to) })).filter(l => l.a && l.b));
  }, landed);

  return {
    added: [...made].sort((a, b) => a[0] - b[0]).map(([i, it]) => ({ ref: cards[i].ref, ...facts(byId(it.id) ?? it) })),
    not_added: missed.length ? missed : undefined,
  };
}

type Change = Place & {
  id: string, name?: string, text?: string, note_style?: NoteStyle, url?: string, hex?: string, tint?: number,
  tags?: string[], add_tags?: string[], remove_tags?: string[], anchored?: boolean, order?: 'front' | 'back',
  unstick?: boolean, rolled_up?: boolean, no_card?: boolean, see_through?: boolean, fit?: string,
  crop?: Box, adjust?: Record<string, number>, flip?: Record<string, boolean>, turn?: number,
  remove_background?: boolean, up_axis?: string, path?: string, cover_path?: string, clear_cover?: boolean,
};

/** Which cards a change is for. A key that is not here is for any card. */
const FOR: Partial<Record<keyof Change, readonly string[]>> = {
  text: ['note', 'text', 'font'], note_style: ['note'], url: ['link'], hex: ['swatch'], tint: ['note', 'sticker', 'fence'],
  rolled_up: ['fence'], no_card: ['image', 'model'], see_through: ['note'], fit: ['image', 'video'], crop: ['image'],
  adjust: ['image', 'video'], flip: ['image'], turn: ['image'], remove_background: ['image'], up_axis: ['model'],
  cover_path: ['audio'], clear_cover: ['audio'], unstick: ['note', 'sticker'],
};

const PLACE_KEYS = ['x', 'y', 'w', 'h', 'rotation'] as const;
const moves = (c: Change) => PLACE_KEYS.some(k => c[k] !== undefined);

function checkChanges(cards: Change[], files: Files) {
  const seen = new Set<string>();
  cards.forEach((c, i) => {
    const it = cardOf(c.id);
    const at = `cards[${i}] (${it.type} ${it.id})`;
    if (seen.has(c.id)) throw new Refusal(`${at} is in the list twice.`);
    seen.add(c.id);
    for (const key of Object.keys(FOR)) {
      // SAFETY: a key of FOR, which is keyed by Change.
      const k = key as keyof Change;
      if (c[k] !== undefined && !FOR[k]!.includes(it.type)) throw new Refusal(`${at} has no ${k}: that is for ${FOR[k]!.join(', ')} cards.`);
    }
    if (c.name !== undefined && it.type === 'title') throw new Refusal(`${at} shows the board's name. Use rename_board.`);
    if (c.text !== undefined && it.type === 'text' && !canEdit(it.id)) throw new Refusal(`${at} is not plain text or Markdown, so mbrd cannot rewrite it. Give "path" to replace the file.`);
    if (c.url !== undefined && !linkTyped(c.url)) throw new Refusal(`${at}: url is not a web address.`);
    if (c.hex !== undefined && !hexOf(c.hex)) throw new Refusal(`${at}: hex should look like #c65b3a.`);
    if (c.tint !== undefined && it.type !== 'sticker' && (c.tint > NOTE_TINTS || (!c.tint && it.type === 'note'))) throw new Refusal(`${at}: tint should be 1 to ${NOTE_TINTS}.`);
    if (c.path !== undefined && !it.asset?.hash) throw new Refusal(`${at} is not made from a file, so it has none to replace.`);
    if (moves(c) && isLocked(it) && c.anchored !== false) throw new Refusal(`${at} is anchored. Give anchored: false to move it.`);
    for (const path of [c.path, c.cover_path]) if (path !== undefined) given(files, path);
  });
}

export async function updateCards({ cards }: { cards: Change[] }, files: Files) {
  checkChanges(cards, files);
  if (cards.some(c => c.text !== undefined || c.note_style)) flushNoteEdit();

  const stay = sameBoard();
  // What waits for a file comes first. A card given another file is a new card.
  const ids = new Map(cards.map(c => [c.id, c.id]));
  const words = new Map<string, string>();
  for (const c of cards) {
    if (c.path !== undefined) {
      const was = new Set(board.items.map(it => it.id));
      await replaceItemFile(c.id, given(files, c.path));
      claimLast();
      await stay();
      const now = byId(c.id) ? c.id : board.items.find(it => !was.has(it.id))?.id;
      if (now) ids.set(c.id, now);
    }
    if (c.cover_path !== undefined) {
      await applyCover(c.id, given(files, c.cover_path));
      claimLast();
    }
    const it = byId(ids.get(c.id)!);
    if (c.text === undefined || !it) continue;
    if (it.type === 'note' && c.text.length > NOTE_SHEET_MAX) {
      const now = await noteToFile(it.id, c.text, true);
      claimLast();
      if (now) ids.set(c.id, now);
    } else if (it.type === 'text') {
      const large = (it.asset ? getAsset(it.asset.hash)?.size ?? 0 : 0) > DOC_ALONE;
      const turn = await askTurn(it.id, large, () => {});
      if (turn?.by) throw new Error(`${turn.by} is writing in “${it.name}”`);
      turn?.end();
      if (!turn && together() && bytesOf(c.text) > DOC_FULL) throw new Error('A document several people have open can be 1 MB at most');
      words.set(it.id, await addFile(new File([c.text], String(it.meta.origName ?? `${it.name}.${it.meta.ext}`), { type: 'text/plain' })));
    }
  }
  await stay();

  asOneStep(`AI: change ${plural(cards.length, 'card')}`, () => {
    const live = cards.flatMap(c => { const it = byId(ids.get(c.id)!); return it ? [{ c, it }] : []; });
    for (const { c, it } of live) {
      const { id } = it;
      if (words.has(id)) setItemText(id, words.get(id));
      if (it.type === 'note' && (c.text !== undefined || c.note_style)) {
        // SAFETY: normalizeNoteRich() checks every field of it.
        const old = it.meta.rich as Record<string, unknown> | null;
        const rich = noteWords(normalizeNoteRich(c.text === undefined ? old : { ...old, blocks: undefined }, c.text ?? it.meta.text), c.note_style);
        setNoteContent(id, rich, flattenNoteRich(rich));
        growNote(id);
      }
      if (it.type === 'font' && c.text !== undefined) setFontText(id, c.text);
      if (c.name !== undefined) renameItem(id, c.name);
      if (c.url !== undefined) {
        const was = linkTyped(String(it.meta.url)), now = linkTyped(c.url)!;
        // A name taken from the old address would go on naming the old place.
        if (was && c.name === undefined && it.name === linkDraft(was).name) renameItem(id, linkDraft(now).name);
        setLinkURL(id, now.href);
      }
      if (c.hex !== undefined) setSwatchHex(id, hexOf(c.hex));
      if (c.tint !== undefined) (it.type === 'fence' ? setFenceTint : it.type === 'sticker' ? setStickerTint : setNoteTint)(id, c.tint);
      if (c.tags) for (const tag of itemTags(it)) if (!c.tags.includes(tag)) setItemsTagged([id], tag, false);
      for (const tag of c.remove_tags ?? []) setItemsTagged([id], tag, false);
      for (const tag of [...c.tags ?? [], ...c.add_tags ?? []]) setItemsTagged([id], tag, true);
      if (c.rolled_up !== undefined) setFenceRolled(id, c.rolled_up);
      if (c.no_card !== undefined) setItemBare(id, c.no_card);
      if (c.see_through !== undefined) setItemFaded(id, c.see_through);
      if (c.fit !== undefined) setItemFit(id, c.fit);
      if (c.crop) setItemCrop(id, c.crop.w === 1 && c.crop.h === 1 ? null : c.crop);
      if (c.adjust) setItemAdjust(id, c.adjust);
      if (c.flip) setItemFlip(id, { x: !!c.flip.x, y: !!c.flip.y });
      if (c.turn !== undefined) setItemRotate(id, c.turn || null);
      if (c.remove_background !== undefined) setItemMatte(id, c.remove_background);
      if (c.up_axis !== undefined) setItemUpAxis(id, c.up_axis);
      if (c.clear_cover) setItemCover(id, null);
    }
    unstickItems(live.filter(({ c }) => c.unstick).map(({ it }) => it.id));
    setItemsLocked(live.filter(({ c }) => c.anchored === false).map(({ it }) => it.id), false);
    place(live.filter(({ c }) => moves(c)));
    setItemsLocked(live.filter(({ c, it }) => c.anchored && !isRider(it)).map(({ it }) => it.id), true);
    withSelection(live.filter(({ c }) => c.order === 'front').map(({ it }) => it.id), raiseSelection);
    withSelection(live.filter(({ c }) => c.order === 'back').map(({ it }) => it.id), lowerSelection);
  });

  return {
    changed: cards.map(c => {
      const id = ids.get(c.id)!;
      const it = byId(id);
      return { ...(id !== c.id && { was: c.id }), ...(it ? facts(it) : { id, gone: true }) };
    }),
  };
}

/** Move and size cards, with what is stuck to them or fenced in them coming along. */
function place(live: { c: Change, it: Item }[]) {
  if (!live.length) return;
  const step = baseStep();
  const own = new Set(live.map(({ it }) => it.id));
  const shift = new Map<string, Point>();
  const targets = live.map(({ c, it }) => {
    const picture = it.type === 'image' || it.type === 'video';
    const box = {
      x: c.x ?? it.x, y: c.y ?? it.y,
      w: clamp(c.w ?? (c.h && picture ? c.h * it.w / it.h : it.w), MIN_SIZE, MAX_SIZE),
      h: clamp(c.h ?? (c.w && picture ? c.w * it.h / it.w : it.h), MIN_SIZE, MAX_SIZE),
    };
    const to = board.settings.snap && it.type !== 'sticker' ? latticeBox({ ...box, rot: it.rot }, step) : box;
    for (const id of travelling([it.id])) {
      if (!own.has(id) && !shift.has(id)) shift.set(id, { x: to.x - it.x, y: to.y - it.y });
    }
    return { id: it.id, ...to, rot: c.rotation ?? it.rot };
  });
  const before = snapshotGeom([...own, ...shift.keys()]);
  const along = before.filter(g => shift.has(g.id)).map(g => ({ id: g.id, x: g.x + shift.get(g.id)!.x, y: g.y + shift.get(g.id)!.y }));
  applyGeom([...targets, ...along]);
  commitGeom('Move cards', before, [...own]);
}

/** Do something that picks cards, and give the person back what they had picked. */
export async function keepingSelection(run: () => void | Promise<void>) {
  const back = held();
  try { await run(); } finally { back(); }
}

function held() {
  const was = [...selection];
  return () => {
    const still = was.filter(id => byId(id));
    if (still.length) select(still); else clearSelection();
  };
}

/** Run a command that acts on the selection on these cards. */
export function withSelection(ids: string[], run: () => void) {
  if (!ids.length) return;
  const back = held();
  select(ids);
  try { run(); } finally { back(); }
}

export function connectCards({ connections = [], remove = [] }: { connections?: LineTo[], remove?: { from: string, to: string }[] }) {
  for (const l of [...connections, ...remove]) { cardOf(l.from); cardOf(l.to); }
  for (const l of connections) {
    if (l.from === l.to) throw new Refusal(`${l.from} cannot be joined to itself.`);
    for (const id of [l.from, l.to]) if (!joins(cardOf(id))) throw new Refusal(`${id}: ${NO_LINE}`);
  }
  const lost = remove.find(l => !areConnected(l.from, l.to));
  if (lost) throw new Refusal(`There is no line between ${lost.from} and ${lost.to}.`);
  asOneStep('AI: connect cards', () => {
    for (const l of remove) toggleConnection(l.from, l.to);
    joinCards(connections.map(l => ({ ...l, a: l.from, b: l.to })));
  });
  const joined = connections.filter(l => areConnected(l.from, l.to)).length;
  return { joined, removed: remove.length, not_joined: connections.length - joined || undefined };
}

/** What a fence has in it, or the whole board's cards. */
export const cardsIn = (fence?: string) => (fence ? fenceFollowers([cardOf(fence).id]) : board.items.filter(isCard).map(it => it.id));

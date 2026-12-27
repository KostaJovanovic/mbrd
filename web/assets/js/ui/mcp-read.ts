// What an AI app is told about the board: a card as plain facts, the board as a
// list, a document's text, and pictures. Reads only; ui/mcp.ts calls it.

import {
  board, boardTags, boardTrail, byId, childFace, childOf, fenceFollowers, fenceOf, isFence, isLocked, isRolled,
  itemAdjust, itemBare, itemCrop, itemFaded, itemFlip, itemMatte, itemRotate, itemTags, selection, stuckTo,
} from '../state.ts';
import { shownName } from '../board-model.ts';
import type { Connection, Item } from '../board-model.ts';
import { itemInRect } from '../geometry.ts';
import { str } from '../util.ts';
import { kindName } from '../canvas/item-dom.ts';
import { stickerShape } from '../stickers/catalogue.ts';
import { getAsset, readText, settled } from '../storage/assets.ts';
import { openPdf } from '../import/pdf.ts';
import { canReadDocument, readDocument } from './documents.ts';
import { boardPreview, EXPORT_DEFAULTS, ppiOf, previewFrame } from './snapshot.ts';
import type { ExportOpts } from './snapshot.ts';
import type { Viewport } from '../canvas/viewport.ts';
import type { McpContent } from '../platform/mcp-tools.ts';

/** Words for the AI: what went wrong and what to do about it. */
export class Refusal extends Error {}

const round = (n: number) => Math.round(n * 10) / 10;

export const text = (words: string): McpContent => ({ type: 'text', text: words });

/** Not a hint on an empty board, nor the TV, which are the app's own. */
export const isCard = (it: Item) => it.type !== 'ghost' && it.type !== 'tv';

export function cardOf(id: string): Item {
  const it = byId(id);
  if (!it) throw new Refusal(`There is no card ${id} on this board. read_board gives the ids.`);
  return it;
}

/** A card without its keys that say nothing. */
export function facts(it: Item): Record<string, unknown> {
  const m = it.meta;
  const kind = kindName(it);
  const hash = it.asset?.hash;
  const child = childOf(it);
  const all: Record<string, unknown> = {
    id: it.id, type: it.type, kind: kind === it.type ? undefined : kind, name: shownName(it) || undefined,
    x: round(it.x), y: round(it.y), w: round(it.w), h: round(it.h), rotation: it.rot ? round(it.rot) : undefined,
    fence: fenceOf(it)?.id, stuck_to: stuckTo(it)?.id,
    tags: itemTags(it).length ? itemTags(it) : undefined,
    anchored: isLocked(it) || undefined,
    text: it.type === 'note' || it.type === 'font' ? str(m.text) : undefined,
    url: str(m.url) || undefined,
    hex: str(m.hex) || undefined,
    sticker: it.type === 'sticker' ? stickerShape(m.shape)?.name : undefined,
    tint: ['note', 'sticker', 'fence'].includes(it.type) ? m.tint : undefined,
    rolled_up: isRolled(it) || undefined,
    cards_inside: child ? childFace(child)?.count ?? 0 : undefined,
    file: hash ? { name: str(m.origName) || undefined, ext: str(m.ext) || undefined, bytes: m.size, missing: !getAsset(hash) || undefined } : undefined,
    crop: itemCrop(it) ?? undefined,
    adjust: itemAdjust(it) ?? undefined,
    flip: itemFlip(it) ?? undefined,
    turn: itemRotate(it) ?? undefined,
    background_removed: itemMatte(it) || undefined,
    no_card: itemBare(it) || undefined,
    see_through: itemFaded(it) || undefined,
  };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined));
}

export const line = ([a, b, meta]: Connection) => ({
  from: a, to: b, label: meta?.label,
  arrow: meta?.dir && { none: undefined, fwd: 'to', back: 'from', both: 'both' }[meta.dir],
  style: meta?.style, color: meta?.color, weight: meta?.weight,
});

export type ReadArgs = {
  ids?: string[], query?: string, type?: string, tag?: string, fence?: string, in_bin?: boolean,
  offset?: number, limit?: number,
};

export function readBoard(args: ReadArgs, id: string, vp: Viewport): McpContent[] {
  const { query, type, tag, fence, offset = 0, limit = 200 } = args;
  if (fence && !isFence(cardOf(fence))) throw new Refusal(`${fence} is not a fence.`);
  const inside = fence ? new Set(fenceFollowers([fence])) : null;
  const wanted = args.ids ? new Set(args.ids) : null;
  const words = query?.toLowerCase();
  const pool = args.in_bin ? board.trash.map(t => t.item) : board.items.filter(isCard);
  const found = pool.filter(it => (!wanted || wanted.has(it.id)) && (!type || it.type === type)
    && (!tag || itemTags(it).includes(tag.toLowerCase())) && (!inside || inside.has(it.id))
    && (!words || [shownName(it), it.meta.text, it.meta.url, ...itemTags(it)].some(s => str(s).toLowerCase().includes(words))));
  const page = found.slice(offset, offset + limit);
  const shown = new Set(page.map(it => it.id));
  const centre = vp.centreWorld();
  const head = {
    board: {
      id, title: board.title, inside: boardTrail().slice(0, -1),
      cards: board.items.filter(isCard).length, in_bin: board.trash.length, tags: boardTags().map(t => t.tag),
      layout: board.arrangement, snap_to_grid: !!board.settings.snap,
    },
    view: { x: round(centre.x), y: round(centre.y), percent: Math.round(vp.zoom * 100) },
    selected: selection.size ? [...selection] : undefined,
    found: found.length,
    next_offset: offset + limit < found.length ? offset + limit : undefined,
    connections: args.in_bin ? undefined : board.connections.filter(([a, b]) => shown.has(a) || shown.has(b)).map(line),
    tour: board.tour.length ? board.tour : undefined,
  };
  return [text(`${JSON.stringify(head)}\nCards:\n${page.map(it => JSON.stringify(facts(it))).join('\n') || 'none'}`)];
}

const BREAKS = new Set(['P', 'DIV', 'LI', 'TR', 'BR', 'PRE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'SECTION']);

/** A drawn document's words, a line to each block and a tab between cells. */
function plain(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
  const inner = [...node.childNodes].map(plain).join('');
  if (BREAKS.has(node.nodeName)) return inner.endsWith('\n') ? inner : `${inner}\n`;
  return node.nodeName === 'TD' || node.nodeName === 'TH' ? `${inner}\t` : inner;
}

const DOC_CHARS = 20000;
const LOOK_EDGE = 1200;

export async function readCard(args: { id: string, page?: number, offset?: number, max_chars?: number }): Promise<McpContent[]> {
  await settled();
  const it = cardOf(args.id);
  const about = facts(it);
  const hash = it.asset?.hash;
  const asset = getAsset(hash);
  const ext = str(it.meta.ext).toLowerCase();
  const { offset = 0, max_chars: most = DOC_CHARS } = args;
  if (hash && asset && (it.type === 'text' || canReadDocument(ext))) {
    let words: string;
    if (it.type === 'text') {
      // Four bytes is the most a character takes.
      words = await readText(hash, (offset + most + 1) * 4);
    } else {
      const { node, release } = await readDocument(asset.blob, ext);
      words = plain(node).replace(/\n{3,}/g, '\n\n');
      release();
    }
    const more = words.length > offset + most;
    return [text(JSON.stringify({ ...about, next_offset: more ? offset + most : undefined })), text(words.slice(offset, offset + most))];
  }
  if (asset && ext === 'pdf') {
    const pdf = await openPdf(asset.blob);
    try {
      const page = args.page ?? 1;
      if (page > pdf.pages) throw new Refusal(`That PDF has ${pdf.pages} pages.`);
      return [text(JSON.stringify({ ...about, page, pages: pdf.pages })), picture(await pdf.render(page, LOOK_EDGE))];
    } finally { pdf.destroy(); }
  }
  // A note, a link or a swatch is all in its facts.
  if (!hash) return [text(JSON.stringify(about))];
  const shot = await draw([it.id], LOOK_EDGE);
  return [text(JSON.stringify(about)), shot.image];
}

function picture(canvas: HTMLCanvasElement): McpContent {
  return { type: 'image', data: canvas.toDataURL('image/jpeg', 0.85).split(',')[1], mimeType: 'image/jpeg' };
}

/** Closer than this, a small card would only be blurred up. */
const LOOK_CLOSEST = 4;

async function draw(only: string[] | null, edge: number) {
  // A photograph still being read would be drawn as its blurred stand-in.
  await settled();
  const opts: ExportOpts = { ...EXPORT_DEFAULTS, only, ppi: ppiOf(LOOK_CLOSEST, board.settings.scale) };
  const frame = previewFrame(opts, edge);
  const canvas = await boardPreview(opts, edge);
  if (!frame || !canvas) throw new Refusal('There is nothing there to look at.');
  return { image: picture(canvas), frame, w: canvas.width, h: canvas.height };
}

export async function look(args: { ids?: string[], fence?: string, on_screen?: boolean, max_edge?: number }, vp: Viewport): Promise<McpContent[]> {
  let only: string[] | null = null;
  if (args.fence) only = [cardOf(args.fence).id, ...fenceFollowers([args.fence])];
  else if (args.ids) only = args.ids.map(id => cardOf(id).id);
  else if (args.on_screen) {
    const { x0, y0, x1, y1 } = vp.visibleRect();
    only = board.items.filter(it => itemInRect(it, x0, y0, x1, y1)).map(it => it.id);
  }
  const { image, frame, w, h } = await draw(only, args.max_edge ?? LOOK_EDGE);
  const per = Math.round(10000 / frame.scale) / 10000;
  return [text(`${w} x ${h} pixels. The pixel (px, py), counted from the top left, is the place `
    + `x = ${round(frame.x)} + px * ${per}, y = ${round(frame.y)} - py * ${per}.`), image];
}

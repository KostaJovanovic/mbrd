// JSON Canvas in and out (format: storage/json-canvas.ts). A dropped .canvas
// merges as one undo step with the files dropped beside it; export is a zip to
// unpack at the top of an Obsidian vault.

import { board, mergeBoard, select } from '../state.ts';
import { normalizeBoard } from '../board-schema.ts';
import { planMerge } from '../merge.ts';
import { toast, busy } from '../notify.ts';
import { addFile, getAsset } from '../storage/assets.ts';
import { saveBlob, onThisBoard } from '../storage/storage.ts';
import { writeZip } from '../storage/zip.ts';
import type { ZipEntry } from '../storage/zip.ts';
import { boardToCanvas, canvasToBoard } from '../storage/json-canvas.ts';
import type { Resolved } from '../storage/json-canvas.ts';
import { classify } from '../canvas/renderers.ts';
import { isSourceCode } from './containers.ts';
import { drawingSvg, readDrawing, INK_VAR } from '../canvas/strokes.ts';
import { currentTier } from '../canvas/drawing.ts';
import { extOf } from '../util.ts';
import { pictureToken, readyPictureRoot } from '../picture-root.ts';
import type { Item } from '../board-model.ts';

export const looksLikeCanvas = (f: File) => /\.canvas$/i.test(f.name);

/** A path compared as Obsidian writes one: forward slashes, no case. */
const plain = (p: string) => p.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
const leaf = (p: string) => p.slice(p.lastIndexOf('/') + 1);

/** File nodes are sought in `companions`, by vault path then name; a miss
 *  becomes a note naming the file. Answers the companions it took. */
export async function importCanvas(file: File, companions: { file: File, path: string }[]): Promise<File[]> {
  const job = busy('Reading ' + file.name);
  const same = onThisBoard();
  try {
    let raw: unknown;
    try {
      raw = JSON.parse(await file.text());
    } catch {
      throw new Error('that file is not JSON');
    }
    const byPath = companions.map(c => ({ file: c.file, path: plain(c.path) }));
    const stored = new Map<File, Resolved>();
    const keep = async (c: File, type?: Resolved['type']): Promise<Resolved> => {
      const known = stored.get(c);
      if (known) return known;
      const out = { hash: await addFile(c), type: type ?? (await isSourceCode(c) ? 'text' : classify(c)), name: c.name };
      stored.set(c, out);
      return out;
    };
    let unmatched = 0;
    const { items, connections } = await canvasToBoard(raw, {
      file: async path => {
        const want = plain(path);
        const hit = byPath.find(c => c.path === want || c.path.endsWith('/' + want))
          ?? byPath.find(c => leaf(c.path) === leaf(want));
        if (!hit) unmatched++;
        return hit ? keep(hit.file) : null;
      },
      text: async (body, name) => keep(new File([body], name, { type: 'text/markdown' }), 'text'),
    });
    if (!(await same())) return [];
    const n = mergeCards({ items, connections }, 'Import ' + file.name);
    if (!n) { toast('There was nothing on that canvas to bring in'); return []; }
    toast(`Brought in ${n} card${n === 1 ? '' : 's'} from ${file.name}`
      + (unmatched
        ? `. ${unmatched} of its files ${unmatched === 1 ? 'was' : 'were'} not in the drop and came in as `
          + 'notes naming them: drop the canvas together with its files to bring them in'
        : ''));
    return [...stored.keys()];
  } catch (err) {
    toast('Could not read that canvas: ' + (err instanceof Error ? err.message : String(err)), 'error');
    return [];
  } finally {
    job.end();
  }
}

/** Foreign cards merged onto the board as one undo step, and selected. Returns
 *  how many arrived. Also used by import/pur-file.ts. */
export function mergeCards(data: { items: unknown, connections: unknown }, label: string): number {
  const incoming = normalizeBoard(data);
  const taken = new Set([...board.items.map(i => i.id), ...board.trash.map(t => t.item.id)]);
  const plan = planMerge(incoming, taken, board.items);
  const n = mergeBoard(plan, label);
  if (n) select(plan.items.map(i => i.id));
  return n;
}

/** A name that is a file name on every system. */
const safeName = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').trim().slice(0, 120) || 'file';

/** `<title>.canvas` and `<title> files/` in one zip; a card with no bytes
 *  becomes a text node with its name. */
export async function exportCanvas(): Promise<boolean> {
  const base = safeName(board.title || 'board');
  const folder = `${base} files`;
  const entries: ZipEntry[] = [];
  const byHash = new Map<string, string>();
  const taken = new Set<string>();
  /** A path in the folder no other file has, with a number before the extension if need be. */
  const claim = (name: string) => {
    let path = `${folder}/${name}`;
    for (let n = 2; taken.has(path.toLowerCase()); n++) {
      const dot = name.lastIndexOf('.');
      path = `${folder}/${dot > 0 ? `${name.slice(0, dot)} ${n}${name.slice(dot)}` : `${name} ${n}`}`;
    }
    taken.add(path.toLowerCase());
    return path;
  };
  const fileFor = (item: Item): string | null => {
    // A drawing has no file, so one is made: an SVG of it, in the board's own
    // colours.
    if (item.type === 'drawing') {
      const svg = drawingSvg(readDrawing(item.meta), currentTier(), ink => pictureToken(INK_VAR[ink]) || '#31261b');
      const path = claim(`${safeName(item.name || 'Drawing')}.svg`);
      entries.push({ name: path, data: new Blob([svg], { type: 'image/svg+xml' }) });
      return path;
    }
    const hash = item.asset?.hash;
    const asset = hash ? getAsset(hash) : null;
    if (!hash || !asset) return null;
    const had = byHash.get(hash);
    if (had) return had;
    const name = safeName(item.name || asset.name || hash.slice(0, 12));
    // A renamed card has lost its extension, and a vault knows a file by nothing else.
    const ext = extOf(asset.name) || asset.ext;
    const bare = ext && extOf(name) !== ext && classify(new File([], name)) === 'generic';
    const path = claim(bare ? `${name}.${ext}` : name);
    byHash.set(hash, path);
    entries.push({ name: path, data: asset.blob });
    return path;
  };
  await readyPictureRoot();
  const canvas = boardToCanvas(board.items, board.connections, fileFor);
  if (!canvas.nodes.length) { toast('There is nothing on the board to export yet'); return false; }
  const job = busy('Writing the canvas');
  try {
    const json = new TextEncoder().encode(JSON.stringify(canvas, null, '\t'));
    const zip = await writeZip([{ name: `${base}.canvas`, data: json }, ...entries], { mime: 'application/zip' });
    await saveBlob(zip, `${base} (JSON Canvas).zip`);
    toast('Saved the board as a JSON Canvas. Unpack it at the top of an Obsidian vault');
    return true;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') return false;
    toast('Could not export the canvas: ' + (err instanceof Error ? err.message : String(err)), 'error');
    return false;
  } finally {
    job.end();
  }
}

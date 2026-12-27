// Your cut-outs: one box with every cut-out of one's own, to add, group, put
// right and delete them, and to make letters or a wallpaper of the ones chosen.
// What is in it is storage/cutouts.ts's, the same on every board. The app and the
// page at /collage both have it, and what differs between them is a CutHost, so
// nothing here may know of a board. The markup is index.html's #cutouts.

import { el, icon, makeEl } from '../util.ts';
import { toast } from '../notify.ts';
import {
  addCutGroup, cutoutPicture, cutoutSmalls, cutoutsNow, groupCutouts, loadCutouts, removeCutGroup, removeCutouts, renameCutGroup,
  type CutBox, type CutGroup,
} from '../storage/cutouts.ts';
import { editCut, type Edited } from './cut-editor.ts';
import { ask, holdStatus, openModal } from './dialog.ts';
import { menuButton, openAnchored, type MenuEntry } from './menu.ts';
import { cutOut, keepCut, keepEdit, pickPictures, sayUncut, type Source } from './wallpaper-cut.ts';

/** What the app and the page each do their own way. */
export type CutHost = {
  letters(ids: readonly string[]): void;
  /** Only where there is a board, and named by what it would do now: '' where no wallpaper is drawn. */
  wallpaper?: { label(): string, use(ids: readonly string[]): Promise<void> };
  /** One was put right with the brush, and is under another id. */
  edited?(was: string, made: Edited): Promise<void>;
  /** Take in those a board has from before there was a box. */
  adopt?(): Promise<void>;
  dropped(data: DataTransfer): Promise<readonly File[]>;
};
let host: CutHost | null = null;
export const setCutHost = (its: CutHost) => { host = its; };

/** The group on show, or '' for all, and the ones chosen in it. */
let view = '';
const chosen = new Set<string>();
/** The last one pressed, which Shift chooses from. */
let from = '';
let dlg: HTMLDialogElement | null = null;
/** Each small copy as an address, by its id. A few KB each, so they are kept. */
const small = new Map<string, string>();
const tiles = new Map<string, HTMLButtonElement>();

const many = (n: number) => (n === 1 ? 'Cut-out' : `${n} cut-outs`);

/** The box, with what the board on screen brings to it. An empty one where nothing can be kept. */
export async function readyCutouts(): Promise<CutBox> {
  try {
    await loadCutouts();
    await host?.adopt?.();
  } catch (err) {
    console.error(err);
  }
  return cutoutsNow();
}

/** An address for the small copy of each, by its id. */
export async function smallCutouts(ids: readonly string[]): Promise<ReadonlyMap<string, string>> {
  const missing = ids.filter(id => !small.has(id));
  if (missing.length) (await cutoutSmalls(missing)).forEach((blob, i) => { if (blob) small.set(missing[i], URL.createObjectURL(blob)); });
  return small;
}

/** Cut each picture out and put it in the box, seen there at once when it is open. Answers the ids of the new ones. */
export async function addCutouts(asked: readonly Source[], group = ''): Promise<string[]> {
  const made: string[] = [];
  try {
    sayUncut(await cutOut(asked, async cut => {
      const id = await keepCut(cut, group);
      made.push(id);
      if (!dlg?.open) return;
      chosen.add(id);
      await draw();
    }));
  } catch (err) {
    console.error(err);
    toast('There is no room left to keep the cut-out', 'error');
  }
  return made;
}

export const fromFiles = (files: readonly File[]): Source[] => files.map(file => ({ name: file.name, blob: file }));

/** Pictures dropped or pasted on a dialog, kept from the board behind it; `well` is ringed while they are over it. */
export function takePictures(on: HTMLElement, well: HTMLElement, take: (files: File[]) => void) {
  const some = (files: readonly File[]) => {
    const pictures = files.filter(f => f.type.startsWith('image/'));
    if (pictures.length) take(pictures);
    else toast('Only picture files can be cut out', 'error');
  };
  let ends = 0;
  const ring = (over: boolean) => {
    clearTimeout(ends);
    well.classList.toggle('is-drop', over);
    // Said again every few hundred ms while it is over the window; no leave can be counted on.
    if (over) ends = setTimeout(ring, 600, false);
  };
  for (const type of ['dragenter', 'dragover', 'dragleave', 'drop'] as const) on.addEventListener(type, e => {
    const data = e.dataTransfer;
    if (!data?.types.some(t => t === 'Files' || t === 'text/uri-list')) return;
    e.preventDefault();
    e.stopPropagation();
    data.dropEffect = 'copy';
    ring(type !== 'drop');
    if (type === 'drop') void host?.dropped(data).then(some);
  });
  on.addEventListener('paste', e => {
    const files = [...e.clipboardData?.files ?? []];
    if (!files.length) return;
    e.preventDefault();
    e.stopPropagation();
    some(files);
  });
}

// SAFETY: each is a <button> of index.html's #cutouts block, which /collage has a copy of.
const button = (id: string) => el(`cutouts-${id}`) as HTMLButtonElement;

/** Open the box, cutting `asked` out into it when given. Settles once it is shut. */
export async function openCutouts(asked: readonly Source[] = []): Promise<void> {
  if (dlg?.open) return;
  if (!dlg) {
    // SAFETY: a <dialog> of the same block.
    dlg = el('cutouts') as HTMLDialogElement;
    wire(dlg);
  }
  chosen.clear();
  from = '';
  await readyCutouts();
  await draw();
  if (dlg.open) return;
  const shut = openModal(dlg, () => {}), letGo = holdStatus(dlg);
  dlg.focus();
  if (asked.length) void addCutouts(asked, view);
  await shut;
  letGo();
}

function wire(box: HTMLDialogElement) {
  // Focus has somewhere to be when the tile that had it is gone.
  box.tabIndex = -1;
  const grid = el('cutouts-grid')!;
  const press = (id: string, act: () => void | Promise<void>) => button(id).addEventListener('click', () => { act()?.catch(failed); });
  press('close', () => box.close());
  press('all', () => {
    const here = shown().map(c => c.id), all = here.every(id => chosen.has(id));
    chosen.clear();
    if (!all) for (const id of here) chosen.add(id);
    mark();
  });
  press('edit', () => edit([...chosen][0]));
  press('delete', remove);
  press('letters', () => { const ids = picked(); box.close(); host?.letters(ids); });
  press('wallpaper', async () => { const ids = picked(); box.close(); await host?.wallpaper?.use(ids); });
  menuButton(button('group'), () => openAnchored(button('group').getBoundingClientRect(), groupRows(), { label: 'Group', owner: button('group'), focus: true }));

  grid.addEventListener('click', e => {
    const tile = tileOf(e);
    if (!tile) return;
    const { id = '' } = tile.dataset;
    if (!id) { void pickPictures().then(files => addCutouts(fromFiles(files), view)); return; }
    const here = shown().map(c => c.id), a = here.indexOf(from), b = here.indexOf(id);
    if (e.shiftKey && a >= 0) for (const one of here.slice(Math.min(a, b), Math.max(a, b) + 1)) chosen.add(one);
    else if (!chosen.delete(id)) chosen.add(id);
    from = id;
    mark();
  });
  grid.addEventListener('dblclick', e => {
    const id = tileOf(e)?.dataset.id;
    if (id) edit(id).catch(failed);
  });
  box.addEventListener('keydown', e => {
    if (e.target instanceof Element && e.target.closest('dialog') !== box) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && chosen.size) remove().catch(failed);
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { for (const { id } of shown()) chosen.add(id); mark(); }
    else return;
    e.preventDefault();
  });
  takePictures(box, grid, files => { void addCutouts(fromFiles(files), view); });
}

const failed = (err: unknown) => {
  console.error(err);
  toast('Your cut-outs could not be changed', 'error');
};
const tileOf = (e: Event) => (e.target instanceof Element ? e.target.closest<HTMLElement>('button') : null);
const shown = () => cutoutsNow().list.filter(c => !view || c.group === view);
/** The ones chosen, in the order they lie in. */
const picked = () => shown().map(c => c.id).filter(id => chosen.has(id));

/** The groups and the tiles, as the box is now. */
async function draw() {
  const { list, groups } = cutoutsNow();
  if (!groups.some(g => g.id === view)) view = '';
  const here = shown(), at = document.activeElement;
  await smallCutouts(here.map(c => c.id));
  for (const id of chosen) if (!here.some(c => c.id === id)) chosen.delete(id);
  for (const id of tiles.keys()) if (!list.some(c => c.id === id)) tiles.delete(id);
  el('cutouts-grid')!.replaceChildren(adder(), ...here.map(({ id }, i) => {
    const tile = tiles.get(id) ?? tileFor(id);
    tile.setAttribute('aria-label', `Cut-out ${i + 1}`);
    return tile;
  }));
  el('cutouts-groups')!.replaceChildren(...groups.length ? [tab('', 'All'), ...groups.map(g => tab(g.id, g.name))] : [], newGroup(groups.length > 0));
  mark();
  // Put back in the page, it has lost the focus, and the keys are the box's only while that is in it.
  if (dlg?.open && document.activeElement === document.body) (at instanceof HTMLElement && at.isConnected ? at : dlg).focus({ preventScroll: true });
}

function tileFor(id: string) {
  const tile = makeEl('button'), img = makeEl('img');
  tile.type = 'button';
  tile.dataset.id = id;
  img.alt = '';
  img.draggable = false;
  img.decoding = 'async';
  img.src = small.get(id) ?? '';
  tile.append(img);
  tiles.set(id, tile);
  return tile;
}

function adder() {
  const tile = makeEl('button', 'cutouts-add');
  tile.type = 'button';
  tile.append(icon('i-plus'), 'Add');
  return tile;
}

/** A group's name over the grid. The one on show has a menu, by a second press or a right click. */
function tab(id: string, name: string) {
  const btn = makeEl('button');
  btn.type = 'button';
  btn.textContent = name;
  btn.setAttribute('aria-pressed', String(id === view));
  const group = cutoutsNow().groups.find(g => g.id === id), menu = () => { if (group) groupMenu(btn, group); };
  btn.addEventListener('contextmenu', e => { e.preventDefault(); menu(); });
  if (group && id === view) {
    btn.append(icon('i-chevron-right'));
    btn.setAttribute('aria-haspopup', 'menu');
    menuButton(btn, menu);
  } else btn.addEventListener('click', () => { view = id; chosen.clear(); draw().catch(failed); });
  return btn;
}

function newGroup(some: boolean) {
  const btn = makeEl('button');
  btn.type = 'button';
  btn.append(icon('i-plus'));
  if (some) { btn.title = 'New group'; btn.setAttribute('aria-label', 'New group'); } else btn.append('New group');
  btn.addEventListener('click', () => { makeGroup().then(id => { if (id) { view = id; chosen.clear(); } return draw(); }).catch(failed); });
  return btn;
}

const nameFor = (title: string, go: string, value = '') => ask({ title, go, field: { value, placeholder: 'Name', maxLength: 40 } });
async function makeGroup() {
  const name = await nameFor('New group', 'Make group');
  return name ? addCutGroup(name) : null;
}

function groupMenu(btn: HTMLElement, { id, name }: CutGroup) {
  openAnchored(btn.getBoundingClientRect(), [
    { label: 'Rename…', icon: 'i-rename', action: () => {
      nameFor('Rename the group', 'Rename', name).then(async to => { if (to) { await renameCutGroup(id, to); await draw(); } }).catch(failed);
    } },
    { label: 'Delete group', icon: 'i-delete', danger: true, action: () => {
      const had = cutoutsNow().list.filter(c => c.group === id).map(c => c.id);
      removeCutGroup(id).then(async () => {
        await draw();
        // Said, for the word Delete may be read as more than it does.
        toast(`${name} deleted, its cut-outs kept`, '', { label: 'Undo', run: () => {
          addCutGroup(name).then(again => groupCutouts(had, again)).then(draw).catch(failed);
        } });
      }).catch(failed);
    } },
  ], { label: name, owner: btn, focus: true });
}

/** Where the ones chosen may go. */
function groupRows(): MenuEntry[] {
  const { list, groups } = cutoutsNow(), ids = picked(), mine = list.filter(c => chosen.has(c.id));
  const put = async (group: string | null) => {
    await groupCutouts(ids, group);
    await draw();
    const name = cutoutsNow().groups.find(g => g.id === group)?.name;
    toast(name ? `${many(ids.length)} put in ${name}` : `${many(ids.length)} taken out of the group`);
  };
  return [
    ...groups.map(({ id, name }): MenuEntry => ({ label: name, check: mine.every(c => c.group === id), action: () => { put(id).catch(failed); } })),
    { label: 'No group', hidden: !mine.some(c => c.group), check: false, action: () => { put(null).catch(failed); } },
    { sep: true, hidden: !groups.length },
    { label: 'New group…', icon: 'i-plus', action: () => { makeGroup().then(id => (id ? put(id) : undefined)).catch(failed); } },
  ];
}

/** What is chosen, on the tiles and in the foot. */
function mark() {
  const n = chosen.size, here = shown();
  for (const [id, tile] of tiles) tile.setAttribute('aria-pressed', String(chosen.has(id)));
  el('cutouts-count')!.textContent = n ? `${n} selected` : '';
  button('all').textContent = n && n === here.length ? 'Select none' : 'Select all';
  button('all').hidden = !here.length;
  for (const id of ['group', 'delete', 'wallpaper', 'letters']) button(id).disabled = !n;
  button('edit').disabled = n !== 1;
  const label = host?.wallpaper?.label() ?? '';
  button('wallpaper').hidden = !label;
  button('wallpaper').textContent = label;
}

async function remove() {
  const ids = picked(), back = await removeCutouts(ids);
  await draw();
  toast(`${many(ids.length)} deleted`, '', { label: 'Undo', run: () => { back().then(draw).catch(failed); } });
}

/** The brush over one of them. */
async function edit(id: string) {
  const row = cutoutsNow().list.find(c => c.id === id);
  if (!row) return;
  const [blob, photo] = await Promise.all([cutoutPicture(id), row.photo ? cutoutPicture(row.photo.id) : null]);
  if (!blob) return;
  const made = await editCut(blob, row.photo && photo ? { blob: photo, x: row.photo.x, y: row.photo.y } : null);
  if (!made) return;
  const now = await keepEdit(id, made);
  if (chosen.delete(id) && now) chosen.add(now);
  await host?.edited?.(id, made);
  await draw();
}

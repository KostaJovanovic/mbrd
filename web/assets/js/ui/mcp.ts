// An AI app's calls, run on the board (the Model Context Protocol; the tools are
// platform/mcp-tools.ts, the way in is desktop/mcp-link.ts, and platform/webmcp.ts for
// an AI built into the browser). One call at a time, and what
// cannot be undone waits for a person's yes in approve(), here and nowhere else.

import { onToast } from '../notify.ts';
import {
  asOneStep, atTop, board, boardPath, byId, canTour, childOf, cleanBoardTitle, commit, deleteTimeline, emptyTrash,
  fenceFollowers, fileTitle, goTo, isFence, lastCommand, lostToMakeRoom, moveIntoBoard, moveUpLevel, notUsersBoard, putInNewBoard, redo, removeItems,
  renameItem, restoreItems, sealRun, select, setBoardMode, setSetting, setTour, timelineAt, timelinePlaying, timelineStale, timelineSteps, undo,
} from '../state.ts';
import { plural } from '../util.ts';
import type { TourStop } from '../board-model.ts';
import type { Point } from '../geometry.ts';
import type { McpBridge } from '../platform/electron.ts';
import {
  boardVersions, currentBoardId, deleteLibraryBoard, duplicateLibraryBoard, listBoards, mergeBoardFile, openBoardVersion,
  openFile, packForShare, renameLibraryBoard, saveDocument, switchBoard,
} from '../storage/storage.ts';
import type { BoardEntry } from '../storage/storage.ts';
import { syncFor } from '../storage/cloud/sync.ts';
import type { Viewport } from '../canvas/viewport.ts';
import type { createCommands } from '../commands.ts';
import { arrangeCards, fitFence, nudgeBoard } from './board-actions.ts';
import { setLens } from './board-view.ts';
import { lookRows } from './appearance-controls.ts';
import { ask } from './dialog.ts';
import { WHIMSY } from './look.ts';
import { paintPanel } from './panel.ts';
import { controlEnabled, controlVisible, SECTIONS, sectionVisible } from './settings-schema.ts';
import { closeSitePage } from './site-page.ts';
import { boardFile, EXPORT_DEFAULTS } from './snapshot.ts';
import { addCards, cardsIn, connectCards, hexOf, keepingSelection, updateCards, withSelection } from './mcp-cards.ts';
import { cardOf, facts, look, readBoard, readCard, Refusal, text } from './mcp-read.ts';
import type { McpAnswer, McpCall, McpContent } from '../platform/mcp-tools.ts';

type Deps = { link: Pick<McpBridge, 'onCall' | 'onCancel' | 'attention'>, vp: Viewport, cmds: ReturnType<typeof createCommands>, started: Promise<unknown> };
/** What a tool answers with: facts for the AI, or content already made. */
type Reply = Record<string, unknown> | McpContent[] | { file: { name: string, blob: Blob } };
type Tool = (args: McpCall['args'], call: McpCall, signal: AbortSignal) => Reply | Promise<Reply>;

let d!: Deps;

// SAFETY: main held the arguments to the tool's schema before sending them
// (checkArgs() in mcp-tools.ts), and each type below is that schema's.
const as = <T>(args: McpCall['args']) => args as T;

/** How long a question waits for somebody to be at the screen. */
const ASK_MS = 5 * 60_000;

/** The one gate in front of what cannot be undone or leaves this computer. */
async function approve(what: string, body: string, go: string, signal: AbortSignal) {
  d.link.attention();
  const late = AbortSignal.timeout(ASK_MS);
  const answer = await ask({
    title: `An AI app wants to ${what}`, body, go, cancel: 'Don’t allow', danger: true,
    signal: AbortSignal.any([signal, late]),
  });
  if (answer === 'go') return;
  throw new Refusal(late.aborted ? 'Nobody answered within 5 minutes, so nothing was changed.'
    : 'The person said no, so nothing was changed. Do not ask again unless they bring it up.');
}

/** A command that asks its own question first, held to the same: it goes when
 *  nobody answers it, or when the AI app gives up. */
async function askedByApp(run: () => void | Promise<void>, signal: AbortSignal) {
  d.link.attention();
  const late = AbortSignal.timeout(ASK_MS);
  // SAFETY: #ask is a <dialog> in index.html.
  const box = document.getElementById('ask') as HTMLDialogElement | null;
  // Answered, the rest of the work has no limit, and a later question is not this one's.
  const answered = new AbortController();
  box?.addEventListener('close', () => answered.abort(), { signal: answered.signal });
  let unanswered = false;
  AbortSignal.any([signal, late]).addEventListener('abort', () => {
    if (box?.open) { unanswered = true; box.close(); }
  }, { signal: answered.signal });
  try { await run(); } finally { answered.abort(); }
  if (unanswered && late.aborted) throw new Refusal('Nobody answered within 5 minutes, so nothing was changed.');
}

/** Timeline steps an AI made: taking back any other needs a yes. */
const own = new Set<string>();
const EDITS = new Set(['add_cards', 'update_cards', 'delete_cards', 'restore_cards', 'empty_bin', 'extract_colours', 'arrange_cards',
  'connect_cards', 'set_tour', 'move_to_board', 'change_settings', 'rename_board']);

const every = (ids: string[]) => ids.map(id => cardOf(id).id);

async function boardAt(id?: string): Promise<BoardEntry> {
  const list = await listBoards();
  const found = list.find(b => (id === undefined ? b.current : b.id === id));
  if (!found) throw new Refusal(`There is no board ${id ?? 'open'}. list_boards gives the ids.`);
  return found;
}

/** The hints on a new board are not cards of anybody's. */
const count = () => cardsIn().length;
const opened = async () => ({ id: await currentBoardId(), title: board.title, cards: count() });

/** A step an app function reports with false and says why in a toast. */
function must(ok: boolean, what: string) {
  if (!ok) throw new Refusal(what);
}

// --- Settings ---

type Setting = {
  id: string, label: string, value: string, set: (value: string) => void,
  /** The values it takes, with the app's word for each. */
  options?: Record<string, string>, min?: number, max?: number, colour?: boolean,
};

const named = (names: readonly string[]) => Object.fromEntries(names.map(n => [n, n]));
const YES_NO = { true: 'on', false: 'off' };

/** The person's alone: the AI switch itself, and the folder, which opens a dialog. */
const PERSONS = new Set(['opt-mcp', 'opt-board-folder']);

/** Every other setting on show in the panel. */
function settings(): Setting[] {
  const ctx = { mobile: board.layoutMode === 'mobile', patch: false };
  const rows: Setting[] = [];
  for (const section of SECTIONS) {
    if (!sectionVisible(section, ctx)) continue;
    for (const c of section.controls) {
      if (!c.id || c.repeat || PERSONS.has(c.id) ||!controlVisible(c, ctx) || !controlEnabled(c, section, ctx)) continue;
      const { id } = c;
      if (c.type === 'range' && id === 'opt-whimsy') {
        rows.push({ id, label: c.label, value: WHIMSY[board.settings.appearance.whimsy ?? 1], options: named(WHIMSY), set: v => d.cmds.setWhimsy(WHIMSY.indexOf(v)) });
      } else if (c.type === 'range' && id === 'opt-palette-sources') {
        rows.push({ id, label: `${c.label}, 0 for all`, value: String(board.paletteSources), min: 0, max: c.max, set: v => setSetting('paletteSources', Number(v)) });
      } else if (c.type === 'picker' && id === 'opt-palette') {
        const el = document.getElementById(id);
        rows.push({
          id, label: c.label, value: el?.dataset.value ?? '', options: Object.fromEntries(c.options!(ctx).map(o => [o.value, o.label])),
          // As the panel's own menu says it (wirePalette(), appearance-controls.ts).
          set: v => el?.dispatchEvent(new CustomEvent('pick', { detail: v })),
        });
      } else if (c.type === 'check' && c.get && c.set) {
        const { set } = c;
        rows.push({ id, label: c.label, value: String(c.get()), options: YES_NO, set: v => set(v === 'true') });
      } else if (c.type === 'range' && c.get && c.set) {
        const { set, stops } = c;
        rows.push(stops
          ? { id, label: c.label, value: stops[c.get()], options: named(stops), set: v => set(stops.indexOf(v)) }
          : { id, label: c.label, value: String(c.get()), min: c.min, max: c.max, set: v => set(Number(v)) });
      } else if (c.type === 'picker' && c.get && c.set && c.options) {
        rows.push({ id, label: c.label, value: c.get(), options: Object.fromEntries(c.options(ctx).map(o => [o.value, o.label])), set: c.set });
      }
    }
  }
  return [...rows, ...lookRows().map(r => ({ ...r, options: r.options && named(r.options) }))];
}

async function changeSetting({ id, value }: { id: string, value: string }, signal: AbortSignal): Promise<string> {
  const row = settings().find(r => r.id === id);
  if (!row) return `${id}: there is no such setting now. read_settings gives the ids.`;
  let next = value;
  if (row.options) {
    if (!Object.keys(row.options).includes(value)) return `${id}: "${value}" is not one of: ${Object.keys(row.options).join(', ')}.`;
  } else if (row.colour) {
    const hex = hexOf(value);
    if (!hex) return `${id}: should look like #c65b3a.`;
    next = hex;
  } else {
    const n = Number(value);
    if (!value.trim() || !(n >= (row.min ?? -Infinity) && n <= (row.max ?? Infinity))) return `${id}: should be a number from ${row.min} to ${row.max}.`;
  }
  // The one setting that sends boards off this computer.
  if (id === 'opt-cloud-all' && next === 'true' && row.value !== next) {
    try {
      await approve('keep all your boards in Google Drive',
        'Every board, and every one made later, is copied to your Drive and kept up to date there.', 'Turn on', signal);
    } catch (err) {
      // The other changes of the call stand.
      if (err instanceof Refusal) return `${id}: ${err.message}`;
      throw err;
    }
  }
  row.set(next);
  return '';
}

// --- The tools ---

/** Opening it would bring that window forward and leave this board here. */
const ELSEWHERE_WINDOW = 'That board is open in another mbrd window. The person has to close it there first.';

const EXPORTS = { jpg: 'image', pdf: 'pdf', svg: 'svg' } as const;

const tools: Record<string, Tool> = {
  list_boards: async () => ({
    boards: (await listBoards()).map(b => ({
      // The row on the shelf is as old as the last save.
      id: b.id, title: b.current ? fileTitle() : b.title, open: b.current || undefined, changed: b.at ? new Date(b.at).toISOString() : undefined, online_only: b.online || undefined,
    })),
  }),

  open_board: async (args, call) => {
    const a = as<{ id?: string, path?: string, merge?: boolean, version?: string }>(args);
    if ((a.id === undefined) === (a.path === undefined)) throw new Refusal('Give either id or path.');
    if (a.path !== undefined) {
      const f = call.files[a.path];
      const file = new File([f.data], f.name);
      if (a.merge) {
        const was = new Set(board.items.map(it => it.id));
        await keepingSelection(async () => { must(await mergeBoardFile(file), 'That board was not added.'); });
        return { added: board.items.filter(it => !was.has(it.id)).map(facts) };
      }
      if (f.path && (await listBoards()).some(b => b.elsewhere && b.path === f.path)) throw new Refusal(ELSEWHERE_WINDOW);
      must(await openFile(file, f.path ? { name: f.name, path: f.path } : null), 'That board was not opened.');
      return opened();
    }
    const b = await boardAt(a.id);
    if (a.version !== undefined) {
      const v = (await boardVersions(b)).find(one => String(one.at) === a.version);
      if (!v) throw new Refusal(`There is no version ${a.version}. list_versions gives them.`);
      // No colon: the words go into a file name.
      must(await openBoardVersion(b, v, new Date(v.at).toISOString().slice(0, 16).replace('T', ' ').replace(':', '.')), 'That version was not opened.');
    } else if (!b.current) {
      if (b.elsewhere) throw new Refusal(ELSEWHERE_WINDOW);
      must(await switchBoard(b.id), 'That board was not opened.');
    }
    return opened();
  },
  create_board: async args => {
    must(await d.cmds.newNamed(as<{ title: string }>(args).title), 'The new board was not made.');
    return opened();
  },
  rename_board: async args => {
    const a = as<{ title: string, id?: string }>(args);
    const b = await boardAt(a.id);
    must(await renameLibraryBoard(b, a.title), 'The board was not renamed.');
    // Its file is renamed behind it: until then the list has the file as another board.
    if (b.current) await saveDocument();
    return { title: cleanBoardTitle(a.title) };
  },
  duplicate_board: async args => {
    const b = await boardAt(as<{ id?: string }>(args).id);
    const was = new Set((await listBoards()).map(one => one.id));
    must(await duplicateLibraryBoard(b.id), 'The board was not copied.');
    const made = (await listBoards()).find(one => !was.has(one.id));
    return { id: made?.id, title: made?.title };
  },
  list_versions: async args => {
    const list = await boardVersions(await boardAt(as<{ id?: string }>(args).id));
    return { versions: list.map(v => ({ version: String(v.at), saved: new Date(v.at).toISOString(), ...(v.cloud ? { in: 'Google Drive' } : { bytes: v.size }) })) };
  },
  delete_board: async (args, _call, signal) => {
    const b = await boardAt(as<{ id: string }>(args).id);
    if (b.current) throw new Refusal('That is the board that is open. Open another one first.');
    await approve(`delete “${b.title || 'Untitled board'}”`, (b.inFolder ? 'Its file goes to the recycle bin.'
      // With no file, the row is the board.
      : b.path ? 'It is taken off the list of boards.' : 'It is deleted for good.')
      + (await syncFor(b.id) ? ' Its copy in Google Drive stays.' : ''), 'Delete', signal);
    must(await deleteLibraryBoard(b.id, { file: b.inFolder ? b.path : '' }), 'The board was not deleted.');
    return { deleted: b.title };
  },

  read_board: async args => readBoard(as(args), await currentBoardId(), d.vp),
  read_card: args => readCard(as(args)),
  look: args => look(as(args), d.vp),

  add_cards: (args, call) => addCards(as(args), call.files, d.vp.centreWorld()),
  update_cards: (args, call) => updateCards(as(args), call.files),
  delete_cards: async (args, _call, signal) => {
    const ids = every(as<{ ids: string[] }>(args).ids);
    // The bin holds so many, and the oldest go for good to make room.
    const lost = lostToMakeRoom(ids);
    if (lost > 0) {
      await approve(`delete ${plural(ids.length, 'card')}`,
        `The bin is almost full, so ${lost === 1 ? 'the oldest card in it is' : `the ${lost} oldest cards in it are`} deleted for good to make room.`, 'Delete', signal);
    }
    const gone = removeItems(ids, `AI: delete ${plural(ids.length, 'card')}`);
    return { deleted: gone.map(t => t.item.id), in_bin: board.trash.length };
  },
  restore_cards: args => {
    const { ids } = as<{ ids: string[] }>(args);
    const lost = ids.find(id => !board.trash.some(t => t.item.id === id));
    if (lost) throw new Refusal(`${lost} is not in the bin. read_board with in_bin gives the ids.`);
    return { restored: restoreItems(ids, null, `AI: restore ${plural(ids.length, 'card')}`).map(facts) };
  },
  empty_bin: async (_args, _call, signal) => {
    const n = board.trash.length;
    if (!n) return { deleted: 0 };
    await approve('empty the bin', `${plural(n, 'card')} in this board’s bin ${n === 1 ? 'is' : 'are'} deleted for good.`, 'Empty it', signal);
    emptyTrash();
    return { deleted: n };
  },
  extract_colours: async args => {
    const { id } = cardOf(as<{ id: string }>(args).id);
    if (!d.cmds.canExtractSwatches(id)) throw new Refusal(`${id} is not a picture with its file here.`);
    const was = new Set(board.items.map(it => it.id));
    await keepingSelection(() => d.cmds.extractSwatches(id));
    return { added: board.items.filter(it => !was.has(it.id)).map(facts) };
  },

  arrange_cards: async args => {
    const a = as<{ how: string, ids?: string[], fence?: string, layout?: string, by?: string, edge?: string, axis?: 'x' | 'y', reference?: string }>(args);
    if (a.fence !== undefined && !isFence(cardOf(a.fence))) throw new Refusal(`${a.fence} is not a fence.`);
    const ids = a.ids ? every(a.ids) : cardsIn(a.fence);
    const need = (key: 'edge' | 'axis' | 'reference' | 'fence') => { if (a[key] === undefined) throw new Refusal(`${a.how} needs "${key}".`); };
    const was = lastCommand();
    if (a.how === 'layout') {
      const wanted = new Set([...ids, ...fenceFollowers(ids)]);
      await arrangeCards(board.items.filter(it => wanted.has(it.id)), {
        ...(a.layout && { name: a.layout }), ...(a.by && { by: a.by === 'nothing' ? '' : a.by }),
        ...(a.fence && !a.ids && { within: a.fence }), label: 'AI: arrange',
      });
    } else if (a.how === 'align') {
      need('edge');
      withSelection(ids, () => d.cmds.alignSelection(a.edge!));
    } else if (a.how === 'distribute') {
      need('axis');
      withSelection(ids, () => d.cmds.distributeSelection(a.axis!));
    } else if (a.how === 'same_size') {
      need('axis');
      need('reference');
      withSelection([...new Set([...ids, cardOf(a.reference!).id])], () => d.cmds.matchSizeSelection(a.reference!, a.axis === 'y' ? 'h' : 'w'));
    } else if (a.how === 'nudge') {
      nudgeBoard(a.ids ? { ids } : a.fence ? { fence: a.fence } : {});
    } else {
      need('fence');
      fitFence(a.fence!);
    }
    if (lastCommand() === was) return { moved: 0 };
    return { cards: ids.flatMap(id => byId(id) ?? []).map(it => ({ id: it.id, x: Math.round(it.x), y: Math.round(it.y), w: Math.round(it.w), h: Math.round(it.h) })) };
  },
  connect_cards: args => connectCards(as(args)),
  set_tour: args => {
    const { stops } = as<{ stops: TourStop[] }>(args);
    const odd = stops.flatMap(s => every(s.cards)).find(id => !canTour(byId(id)));
    if (odd) throw new Refusal(`${odd} cannot be on the tour: use the card or the fence it belongs to.`);
    const was = board.tour;
    commit('AI: set the tour', () => setTour(stops), () => setTour(was));
    return { stops: board.tour };
  },

  enter_board: args => {
    const it = cardOf(as<{ id: string }>(args).id);
    if (!childOf(it)) throw new Refusal(`${it.id} is not a board card.`);
    const was = boardPath().length;
    d.cmds.openBoard(it.id);
    must(boardPath().length > was, 'That board could not be opened.');
    return { title: board.title, cards: count() };
  },
  leave_board: async () => {
    if (atTop()) throw new Refusal('This board is not inside another one.');
    const was = boardPath().length;
    await d.cmds.leaveBoard();
    must(boardPath().length < was, 'The board above could not be opened.');
    return { title: board.title, cards: count() };
  },
  move_to_board: args => {
    const a = as<{ ids: string[], to: string, name?: string }>(args);
    const ids = every(a.ids);
    if (a.to === 'new') {
      const card = asOneStep('AI: put in a new board', () => {
        const made = putInNewBoard(ids);
        if (made && a.name) renameItem(made.id, a.name);
        return made;
      });
      if (!card) throw new Refusal('Those cards could not be put in a new board.');
      return { board: facts(byId(card.id) ?? card) };
    }
    if (a.to !== 'up' && !childOf(cardOf(a.to))) throw new Refusal(`${a.to} is not a board card.`);
    const moved = a.to === 'up' ? moveUpLevel(ids) : moveIntoBoard(ids, a.to);
    must(moved > 0, 'None of those cards could be moved there.');
    return { moved };
  },

  read_settings: () => ({ settings: settings().map(({ id, label, value, options, min, max }) => ({ id, label, value, options, min, max })) }),
  change_settings: async (args, _call, signal) => {
    const { changes } = as<{ changes: { id: string, value: string }[] }>(args);
    const wrong: string[] = [];
    // One by one: a setting can be there only once another is on.
    for (const change of changes) {
      const why = await changeSetting(change, signal);
      if (why) wrong.push(why);
    }
    paintPanel();
    if (wrong.length === changes.length) throw new Refusal(wrong.join('\n'));
    return { changed: changes.length - wrong.length, not_changed: wrong.length ? wrong : undefined };
  },
  show: args => {
    const a = as<{ ids?: string[], select?: boolean, whole_board?: boolean, point?: Point, zoom?: number, view?: string }>(args);
    const ids = every(a.ids ?? []);
    if (a.view === 'feed') { d.cmds.tourStop(); setLens('feed'); setBoardMode('mobile'); return { view: 'feed' }; }
    if (a.view === 'tour') { canvas(); must(d.cmds.tourStart(), 'This board has no tour. set_tour makes one.'); return { view: 'tour' }; }
    if (a.view === 'end_tour') d.cmds.tourStop();
    canvas();
    if (a.select) select(ids);
    if (ids.length) d.cmds.zoomToItems(ids);
    else if (a.whole_board) d.cmds.fit();
    else if (a.point) d.vp.centreOn(a.point, a.zoom ? 0 : undefined);
    if (a.zoom) d.cmds.zoomTo(a.zoom);
    return { view: 'canvas' };
  },
  undo: async (args, _call, signal) => {
    const a = as<{ steps?: number, redo?: boolean }>(args);
    const steps = a.steps ?? 1;
    let allowed = false, n = 0;
    for (; n < steps; n++) {
      if (a.redo) { if (!redo()) break; continue; }
      const step = lastCommand()?.step ?? timelineSteps()[timelineAt() - 1]?.id;
      if (!step) break;
      if (!own.has(step) && !allowed) {
        const label = lastCommand()?.label ?? timelineSteps()[timelineAt() - 1]?.label;
        // One yes covers all that is left of the call.
        const left = Math.max(1, Math.min(steps - n, timelineAt()));
        await approve('undo your work', (left > 1 ? `It takes back ${left} steps. ` : '')
          + `The next step back is one you made: “${label}”.`, 'Undo', signal);
        allowed = true;
      }
      if (!undo()) break;
    }
    return { [a.redo ? 'redone' : 'undone']: n };
  },
  read_history: args => {
    const steps = timelineSteps().map((s, i) => ({ step: i + 1, what: s.name ?? s.label, at: new Date(s.at).toISOString(), by_ai: own.has(s.id) || undefined }));
    return { stands_at: timelineAt(), total: steps.length, steps: steps.reverse().slice(0, as<{ limit?: number }>(args).limit ?? 50) };
  },
  go_to_step: args => {
    const { step } = as<{ step: number }>(args);
    if (step > timelineSteps().length) throw new Refusal(`The history has ${timelineSteps().length} steps.`);
    if (timelineStale()) throw new Refusal('This history does not match the board, so going back could lose cards. The board stays as it is.');
    goTo(step);
    return { stands_at: timelineAt() };
  },
  delete_history: async (_args, _call, signal) => {
    const n = timelineSteps().length;
    if (!n) return { deleted: 0 };
    await approve('delete this board’s history', `${plural(n, 'step')} ${n === 1 ? 'goes' : 'go'} for good, undo included. The cards stay as they are.`, 'Delete', signal);
    deleteTimeline();
    return { deleted: n };
  },
  export_board: async (args, call, signal) => {
    const a = as<{ format: 'mbrd' | keyof typeof EXPORTS, path?: string, ids?: string[], dpi?: number }>(args);
    const only = a.ids ? every(a.ids) : null;
    if (call.exists) await approve('write over a file', `${a.path}\nis there already, and its contents are replaced.`, 'Replace', signal);
    const blob = a.format === 'mbrd' ? (await packForShare({ history: true })).blob
      : (await boardFile(EXPORTS[a.format], { ...EXPORT_DEFAULTS, only, ...(a.dpi && { ppi: a.dpi }) }))?.file;
    if (!blob) throw new Refusal('There is nothing there to export.');
    return { file: { name: `${cleanBoardTitle(board.title) || 'board'}.${a.format}`, blob } };
  },
  // The app asks its own question here, with what it would do and save.
  optimize_board: async (args, _call, signal) => {
    await askedByApp(as<{ discard_originals?: boolean }>(args).discard_originals ? d.cmds.discardOriginals : d.cmds.optimize, signal);
    return {};
  },
  cloud: async (args, _call, signal) => {
    const { action } = as<{ action: string }>(args);
    const title = board.title || 'Untitled board';
    if (action === 'share_link') {
      await approve('share this board', `“${title}” is uploaded to your Google Drive, and anyone with the link can open it.`, 'Share', signal);
      await d.cmds.shareLink();
    } else if (action === 'sync' || action === 'sync_now') {
      await approve('send this board to Google Drive', `“${title}” is ${action === 'sync' ? 'copied to your Drive and kept up to date there' : 'updated in your Drive'}.`, 'Send', signal);
      await (action === 'sync' ? d.cmds.cloudSync() : d.cmds.cloudPush());
    } else {
      // Both ask their own question.
      await askedByApp(action === 'stop_sync' ? d.cmds.cloudStop : d.cmds.cloudPurge, signal);
    }
    return {};
  },
};

/** Tests hold this to the tool list. */
export const toolNames = () => Object.keys(tools);

/** Places are the canvas's: the Feed packs its own. */
function canvas() {
  if (board.layoutMode === 'mobile') setBoardMode('desktop');
}

/** Tools that neither read nor change what is on the board. */
const ELSEWHERE = new Set(['list_boards', 'open_board', 'create_board', 'rename_board', 'duplicate_board', 'list_versions',
  'delete_board', 'read_settings', 'show', 'cloud', 'read_history']);

async function run(call: McpCall, signal: AbortSignal): Promise<McpAnswer> {
  const said: string[] = [];
  onToast(words => { said.push(words); });
  const heard = () => (said.length ? [text(`mbrd said: ${said.join(' / ')}`)] : []);
  try {
    await d.started;
    closeSitePage();
    if (notUsersBoard() && call.tool !== 'list_boards') throw new Refusal('The page on screen is one of mbrd’s own, not a board. The person has to go back to their board first.');
    if (timelinePlaying()) throw new Refusal('The board’s history is playing, so nothing can be changed now. Try again in a moment.');
    if (!ELSEWHERE.has(call.tool)) canvas();
    const was = new Set(timelineSteps().map(s => s.id));
    const reply = await tools[call.tool](call.args, call, signal);
    if (EDITS.has(call.tool)) {
      for (const s of timelineSteps()) if (!was.has(s.id)) own.add(s.id);
      // Or the person's next change of the same thing joins this step, and is the AI's to undo.
      sealRun();
    }
    if (Array.isArray(reply)) return { content: [...reply, ...heard()] };
    if ('file' in reply) {
      // SAFETY: `file` is export_board's alone, and always this.
      const { name, blob } = reply.file as { name: string, blob: Blob };
      return { content: heard(), file: { name, data: await blob.arrayBuffer() } };
    }
    return { content: [text(JSON.stringify(reply)), ...heard()] };
  } catch (err) {
    if (!(err instanceof Refusal)) console.error('[mbrd] an AI app’s call failed:', call.tool, err);
    return { content: [text(err instanceof Error ? err.message : String(err)), ...heard()], isError: true };
  } finally {
    onToast(null);
  }
}

export function initMcp(deps: Deps) {
  d = deps;
  const live = new Map<string, AbortController>();
  let turn: Promise<unknown> = Promise.resolve();
  d.link.onCall(call => {
    const control = new AbortController();
    live.set(call.id, control);
    const job = turn.then(() => (control.signal.aborted
      ? { content: [text('Stopped before it began.')], isError: true } : run(call, control.signal)));
    turn = job.then(() => live.delete(call.id));
    return job;
  });
  d.link.onCancel(id => live.get(id)?.abort());
}

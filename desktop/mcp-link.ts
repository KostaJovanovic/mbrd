// AI apps' way into the running app: a pipe on this computer that mcp-server.ts
// connects to. Closed until the person turns the switch on, and every start has
// a new name and a new token. Nothing here trusts a call: its arguments are held
// to the tool's schema and its paths to mcp-paths.mts before the page hears it.

import { app, ipcMain } from 'electron';
import type { BrowserWindow, IpcMainEvent, IpcMainInvokeEvent, WebContents } from 'electron';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { copyFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readFile, realpath, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import type { Server, Socket } from 'node:net';
import { basename, isAbsolute, join, relative } from 'node:path';
import { writeAtomic } from './atomic.mts';
import { vouch, vouchPicked } from './files.ts';
import { log } from './log.ts';
import { readable, writable } from './mcp-paths.mts';
import { lineReader } from './mcp-protocol.mts';
import { checkArgs, pathsToRead, toolNamed } from '../web/assets/js/platform/mcp-tools.ts';
import type { McpAnswer, McpCall } from '../web/assets/js/platform/mcp-tools.ts';

/** mcp.json in the data folder: what mcp-server.ts needs to connect, or to start mbrd. */
export type LinkState = { on: boolean, pipe: string, token: string, command: string, args: string[] };

type Shell = {
  /** The one board AI apps work on. */
  board: () => WebContents | null,
  /** Whether this is a board's page, in any window. */
  isBoard: (contents: WebContents) => boolean,
  window: () => BrowserWindow | null,
  /** Bring the board up: a window where there is none. */
  show: () => void,
};

let shell: Shell;
let server: Server | null = null;
const sockets = new Set<Socket>();

const file = () => join(app.getPath('userData'), 'mcp.json');

// --- Starting mbrd, and what the person copies ---

/** An AppImage runs from a mount that is gone once it closes. */
const appImage = process.env.APPIMAGE;
const command = appImage || process.execPath;

function launchArgs(): string[] {
  const args = app.isPackaged ? [] : [app.getAppPath()];
  if (app.commandLine.hasSwitch('user-data-dir')) args.push(`--user-data-dir=${app.getPath('userData')}`);
  return args;
}

function setup(): string {
  const script = appImage ? join(app.getPath('userData'), 'mcp.js') : join(__dirname, 'mcp.js');
  return JSON.stringify({
    mcpServers: { mbrd: { command, args: [script, app.getPath('userData')], env: { ELECTRON_RUN_AS_NODE: '1' } } },
  }, null, 2);
}

// --- The switch ---

function isOn(): boolean {
  try {
    const kept: unknown = JSON.parse(readFileSync(file(), 'utf8'));
    return !!kept && typeof kept === 'object' && 'on' in kept && kept.on === true;
  } catch {
    // No file: never turned on.
    return false;
  }
}

/** Only this account may read the token. Windows keeps the data folder that way itself. */
const keep = (state: Partial<LinkState>) => writeFileSync(file(), JSON.stringify(state), { mode: 0o600 });

function open(): void {
  const name = `mbrd-${randomBytes(16).toString('hex')}`;
  const pipe = process.platform === 'win32' ? `\\\\.\\pipe\\${name}` : join(app.getPath('userData'), 'mcp.sock');
  const token = randomBytes(32).toString('hex');
  // Left behind by a copy that was killed.
  if (process.platform !== 'win32') rmSync(pipe, { force: true });
  if (appImage) copyFileSync(join(__dirname, 'mcp.js'), join(app.getPath('userData'), 'mcp.js'));
  const mine = createServer(socket => greet(socket, token));
  server = mine;
  mine.on('error', err => log('error', 'the way in for AI apps failed', { err: String(err) }));
  mine.listen(pipe, () => {
    if (server !== mine) return;
    keep({ on: true, pipe, token, command, args: launchArgs() });
    log('info', 'AI apps are let in');
  });
}

function close(): void {
  server?.close();
  server = null;
  for (const socket of sockets) socket.destroy();
}

function allow(on: boolean): void {
  if (on === !!server) return;
  if (on) { open(); return; }
  close();
  keep({ on: false });
  log('info', 'AI apps are shut out');
}

// --- One AI app ---

type Said = { token?: unknown, id?: unknown, tool?: unknown, args?: unknown, cancel?: unknown };

const matches = (said: unknown, token: string) =>
  typeof said === 'string' && said.length === token.length && timingSafeEqual(Buffer.from(said), Buffer.from(token));

function greet(socket: Socket, token: string): void {
  sockets.add(socket);
  /** The page's id for each call of this app, by its own. */
  const calls = new Map<unknown, string>();
  let known = false;
  const say = (message: { ready: true } | { id: unknown, answer: McpAnswer }) => { if (!socket.destroyed) socket.write(`${JSON.stringify(message)}\n`); };
  const read = lineReader(line => {
    let said: Said;
    try {
      const parsed: unknown = JSON.parse(line);
      if (!parsed || typeof parsed !== 'object') throw new Error('not an object');
      said = parsed;
    } catch { socket.destroy(); return; }
    if (!known) {
      known = matches(said.token, token);
      if (known) say({ ready: true });
      else { log('warn', 'refused a connection with the wrong token'); socket.destroy(); }
      return;
    }
    if (said.cancel !== undefined) { cancel(calls.get(said.cancel)); return; }
    const id = `ai-${++count}`;
    calls.set(said.id, id);
    void answer(id, said.tool, said.args).then(got => { calls.delete(said.id); say({ id: said.id, answer: got }); });
  });
  socket.setEncoding('utf8');
  socket.on('data', (chunk: string) => { if (!read(chunk)) socket.destroy(); });
  socket.on('error', () => socket.destroy());
  // Whoever asked has gone, so a question on screen goes too.
  socket.on('close', () => { sockets.delete(socket); for (const id of calls.values()) cancel(id); });
}

// --- One call ---

let count = 0;
const asked = new Map<string, (answer: McpAnswer) => void>();
const refusal = (words: string): McpAnswer => ({ content: [{ type: 'text', text: words }], isError: true });

/** Cancelled before the page had them: their files are being read, or mbrd is starting. */
const cancelled = new Set<string>();

function cancel(id: string | undefined): void {
  if (!id) return;
  if (asked.has(id)) shell.board()?.send('mcp:cancel', id);
  else cancelled.add(id);
}

async function answer(id: string, name: unknown, args: unknown): Promise<McpAnswer> {
  const tool = toolNamed(name);
  const wrong = tool ? checkArgs(tool.inputSchema, args) : `Unknown tool: ${String(name)}`;
  if (!tool || wrong) return refusal(wrong);
  // SAFETY: checkArgs() held it to a schema whose root is an object.
  const checked = args as Record<string, unknown>;
  try {
    const files = await readAll(tool.name, checked);
    const to = tool.name === 'export_board' ? await exportTo(checked) : null;
    const got = await ask({ id, tool: tool.name, args: checked, files, exists: !!to?.exists });
    if (!got.isError) for (const file of Object.values(files)) if (file.path) vouchPicked(file.path);
    if (!got.file) return got;
    const saved = await save(got.file, to);
    log('info', 'saved an export for an AI app', { path: saved });
    return { content: [{ type: 'text', text: JSON.stringify({ saved, bytes: got.file.data.byteLength }) }, ...got.content] };
  } catch (err) {
    log('warn', 'an AI app’s call failed', { tool: tool.name, err: String(err) });
    return refusal(err instanceof Error ? err.message : String(err));
  } finally {
    cancelled.delete(id);
  }
}

const inside = (folder: string, path: string) => {
  const way = relative(folder, path);
  return !!way && !way.startsWith('..') && !isAbsolute(way);
};

async function readAll(tool: string, args: Record<string, unknown>): Promise<McpCall['files']> {
  const opening = tool === 'open_board';
  const files: McpCall['files'] = {};
  for (const path of pathsToRead(tool, args)) {
    const real = await readable(path, opening ? 'board' : 'card');
    // The token above is in there, and a card can end up in a shared board.
    if (!opening && inside(await realpath(app.getPath('userData')), real)) throw new Error(`${path} is mbrd's own file.`);
    const raw = await readFile(real);
    // Copy: `.buffer` of a pooled Buffer holds other data too.
    const data = new Uint8Array(raw).buffer;
    files[path] = { name: basename(real), data };
    // A board that is opened is saved back to its own file, as one opened by
    // hand. In later runs too only once it did open (answer()).
    if (opening && args.merge !== true) {
      vouch(real);
      files[path].path = real;
    }
  }
  return files;
}

const exportTo = async (args: Record<string, unknown>) =>
  (typeof args.path === 'string' ? writable(args.path, String(args.format)) : null);

/** Write an export. Without a path, under the first free name in Downloads. */
async function save({ name, data }: { name: string, data: ArrayBuffer }, to: { path: string, exists: boolean } | null): Promise<string> {
  const bytes = Buffer.from(data);
  // The page asked the person before answering (approve(), ui/mcp.ts).
  if (to?.exists) {
    await writeAtomic(to.path, bytes, `${to.path}.mbrd-tmp`);
    return to.path;
  }
  // `wx` refuses a file that has appeared since.
  if (to) { await writeFile(to.path, bytes, { flag: 'wx' }); return to.path; }
  const clean = basename(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/^[. ]+/, '') || 'board';
  const dot = clean.lastIndexOf('.');
  for (let n = 1; n < 1000; n++) {
    const path = join(app.getPath('downloads'), n === 1 ? clean : `${clean.slice(0, dot)} (${n})${clean.slice(dot)}`);
    try {
      await writeFile(path, bytes, { flag: 'wx' });
      return path;
    } catch (err) {
      if (!(err instanceof Error && 'code' in err && err.code === 'EEXIST')) throw err;
    }
  }
  throw new Error('There are too many files with that name in Downloads.');
}

// --- The page ---

/** How long the board has to come up. */
const PAGE_MS = 60_000;
/** The boards that listen. Each window's says so, for when the one before it closes. */
const ready = new WeakSet<WebContents>();
/** The board that has what is in `asked`. */
let working: WebContents | null = null;
let waiting: (() => void)[] = [];

function pageReady(): Promise<void> {
  shell.show();
  const board = shell.board();
  if (board && ready.has(board)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const late = setTimeout(() => reject(new Error('mbrd did not come up in time. Try again.')), PAGE_MS);
    waiting.push(() => { clearTimeout(late); resolve(); });
  });
}

async function ask(call: McpCall): Promise<McpAnswer> {
  await pageReady();
  if (cancelled.has(call.id)) throw new Error('cancelled');
  const board = shell.board();
  if (!board) throw new Error('mbrd was closed.');
  return new Promise(resolve => {
    asked.set(call.id, resolve);
    working = board;
    board.send('mcp:call', call);
  });
}

/** The page is going or gone: what it was asked will not be answered. */
export function pageGone(board: WebContents): void {
  ready.delete(board);
  if (board !== working) return;
  for (const settle of asked.values()) settle(refusal('mbrd reloaded before it finished. Look at the board before trying again.'));
  asked.clear();
}

export function initLink(given: Shell): void {
  shell = given;
  const fromBoard = (event: IpcMainEvent | IpcMainInvokeEvent) => event.sender === shell.board();
  const say = () => ({ on: !!server, setup: setup() });
  // The switch is in every window's settings.
  ipcMain.handle('mcp:state', event => (shell.isBoard(event.sender) ? say() : null));
  ipcMain.handle('mcp:allow', (event, on: unknown) => {
    if (!shell.isBoard(event.sender) || typeof on !== 'boolean') return null;
    allow(on);
    return say();
  });
  ipcMain.on('mcp:ready', event => {
    if (shell.isBoard(event.sender)) ready.add(event.sender);
    if (!fromBoard(event)) return;
    for (const go of waiting) go();
    waiting = [];
  });
  ipcMain.on('mcp:answer', (event, id: unknown, got: McpAnswer) => {
    if (!fromBoard(event) || typeof id !== 'string') return;
    asked.get(id)?.(got);
    asked.delete(id);
  });
  ipcMain.on('mcp:attention', event => {
    const win = shell.window();
    if (!fromBoard(event) || !win || win.isFocused()) return;
    // Flashed and not raised: nobody's keys are taken from them.
    win.flashFrame(true);
    win.once('focus', () => win.flashFrame(false));
  });
  app.on('will-quit', close);
  if (isOn()) open();
}

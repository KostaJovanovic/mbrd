// The program an AI app runs (dist/mcp.js, under mbrd's own exe as plain Node):
// the protocol on stdin and stdout, and each call passed to the open mbrd over
// mcp-link.ts's pipe. Starts mbrd when it is closed, and only for a call.
// Nothing but the protocol may be written to stdout.

import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { connect } from 'node:net';
import type { Socket } from 'node:net';
import { join } from 'node:path';
import { lineReader, openSession } from './mcp-protocol.mts';
import type { McpAnswer } from '../web/assets/js/platform/mcp-tools.ts';
import type { LinkState } from './mcp-link.ts';

/** mbrd's data folder, from the setup the person copied. */
const dataDir = process.argv[2] ?? '';

/** How long mbrd has to start, on a cold disk. */
const START_MS = 60_000;
const RETRY_MS = 300;

const OFF = 'mbrd does not let AI apps in at the moment. Ask the person to open mbrd and turn on '
  + '"Let AI apps work on boards" in its sidebar, under Settings.';

async function state(): Promise<LinkState | null> {
  try {
    // SAFETY: mbrd's own file, and a torn one fails to parse or to connect.
    return JSON.parse(await readFile(join(dataDir, 'mcp.json'), 'utf8')) as LinkState;
  } catch {
    return null;
  }
}

type Link = {
  call: (tool: string, args: Record<string, unknown>, signal: AbortSignal) => Promise<McpAnswer>,
  open: boolean,
};

/** Connect to the running mbrd. Rejects when none answers. */
function reach({ pipe, token }: LinkState): Promise<Link> {
  return new Promise((resolve, reject) => {
    const waiting = new Map<number, { resolve: (answer: McpAnswer) => void, reject: (err: Error) => void }>();
    let last = 0;
    const socket: Socket = connect(pipe);
    const say = (message: { token: string } | { cancel: number } | { id: number, tool: string, args: Record<string, unknown> }) => socket.write(`${JSON.stringify(message)}\n`);
    const link: Link = {
      open: true,
      call: (tool, args, signal) => new Promise((done, fail) => {
        const id = ++last;
        waiting.set(id, { resolve: done, reject: fail });
        signal.addEventListener('abort', () => { say({ cancel: id }); waiting.delete(id); fail(new Error('cancelled')); }, { once: true });
        say({ id, tool, args });
      }),
    };
    const read = lineReader(line => {
      // SAFETY: the pipe's far end is mbrd, which was given the token.
      const message = JSON.parse(line) as { ready?: true, id?: number, answer?: McpAnswer };
      if (message.ready) { resolve(link); return; }
      const one = waiting.get(message.id ?? 0);
      waiting.delete(message.id ?? 0);
      if (message.answer) one?.resolve(message.answer);
    });
    socket.setEncoding('utf8');
    socket.on('connect', () => say({ token }));
    socket.on('data', (chunk: string) => { if (!read(chunk)) socket.destroy(); });
    socket.on('error', reject);
    socket.on('close', () => {
      link.open = false;
      reject(new Error('closed'));
      for (const one of waiting.values()) one.reject(new Error('mbrd was closed before it finished. Look at the board before trying again.'));
    });
  });
}

function launch({ command, args }: LinkState) {
  // Without this the app would start as plain Node, as this program did.
  const { ELECTRON_RUN_AS_NODE: _, ...env } = process.env;
  const child = spawn(command, [...args, '--from-mcp'], { detached: true, stdio: 'ignore', env });
  child.on('error', err => console.error('could not start mbrd:', err));
  child.unref();
}

const pause = (ms: number) => new Promise(resolve => { setTimeout(resolve, ms); });

async function join_(): Promise<Link> {
  const first = await state();
  if (!first?.on) throw new Error(OFF);
  try { return await reach(first); } catch { launch(first); }
  for (const until = Date.now() + START_MS; Date.now() < until;) {
    await pause(RETRY_MS);
    // Read again: each start has a new pipe and a new token.
    const now = await state();
    if (!now?.on) throw new Error(OFF);
    const link = await reach(now).catch(() => null);
    if (link) return link;
  }
  throw new Error('mbrd did not start. Ask the person to open it.');
}

let joining: Promise<Link> | null = null;

/** The one connection, made again when mbrd was closed. Two calls at once start one mbrd. */
async function linked(): Promise<Link> {
  const seen = joining;
  const have = seen && await seen.catch(() => null);
  if (have?.open) return have;
  // Another call may have begun a new one meanwhile.
  if (!joining || joining === seen) joining = join_();
  const mine = joining;
  try { return await mine; } catch (err) { if (joining === mine) joining = null; throw err; }
}

function version(): string {
  try {
    // SAFETY: the app's own package.json, beside dist/.
    return (JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as { version: string }).version;
  } catch {
    return '0';
  }
}

const session = openSession({
  version: version(),
  send: message => { process.stdout.write(`${JSON.stringify(message)}\n`); },
  call: async (tool, args, signal) => {
    const link = await linked();
    // An abort from before the call was sent is not told again.
    signal.throwIfAborted();
    return link.call(tool, args, signal);
  },
});

const read = lineReader(session);
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => { if (!read(chunk)) process.exit(1); });
// The AI app has gone, and the pipe closing with this process cancels what it asked.
process.stdin.on('end', () => process.exit(0));
process.stdout.on('error', () => process.exit(0));

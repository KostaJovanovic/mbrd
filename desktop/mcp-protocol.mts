// The Model Context Protocol, as a server speaks it to one AI app: JSON-RPC, a
// message to a line. Both eras: 2026-07-28, where each request says its version,
// and the older ones that begin with `initialize`. No `app`, no streams and no
// board: mcp-server.ts gives it those, and the root suite runs it.

import { INSTRUCTIONS, TOOLS, checkArgs, toolNamed } from '../web/assets/js/platform/mcp-tools.ts';
import type { McpAnswer } from '../web/assets/js/platform/mcp-tools.ts';

const MODERN = ['2026-07-28'];
// The newest first: it is the answer to a version this does not know.
const OLDER = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const META = 'io.modelcontextprotocol/';

/** How often an AI app is told a call is still going, so it does not give up. */
const PROGRESS_MS = 10_000;
/** How long a client may keep the tool list, which changes only with the app. */
const LIST_TTL_MS = 3_600_000;

type Id = string | number;
type Fields = Record<string, unknown>;
type Host = {
  version: string,
  send: (message: Fields) => void,
  /** Run a checked call on the board. Rejects with words for the AI. */
  call: (tool: string, args: Fields, signal: AbortSignal) => Promise<McpAnswer>,
};

const isFields = (v: unknown): v is Fields => typeof v === 'object' && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is Id => typeof v === 'string' || typeof v === 'number';

class RpcError extends Error {
  code: number;
  data: Fields | undefined;
  constructor(code: number, message: string, data?: Fields) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

const failed = (words: string): McpAnswer => ({ content: [{ type: 'text', text: words }], isError: true });

/** One AI app's conversation. Hand each line it sends to the function this answers. */
export function openSession({ version, send, call }: Host): (line: string) => void {
  const me = { name: 'mbrd', title: 'mbrd', version };
  const live = new Map<Id, AbortController>();

  /** Whether the request is of the era that names its version in each request. */
  function isModern(params: Fields): boolean {
    const meta = isFields(params._meta) ? params._meta : {};
    const asked = meta[`${META}protocolVersion`];
    if (asked === undefined) return false;
    if (typeof asked !== 'string' || !MODERN.includes(asked)) {
      throw new RpcError(-32022, 'Unsupported protocol version', { supported: [...MODERN, ...OLDER], requested: asked });
    }
    if (!isFields(meta[`${META}clientCapabilities`])) throw new RpcError(-32602, `_meta["${META}clientCapabilities"] is missing`);
    return true;
  }

  async function callTool(id: Id, params: Fields): Promise<McpAnswer | null> {
    const tool = toolNamed(params.name);
    if (!tool) throw new RpcError(-32602, `Unknown tool: ${String(params.name)}`);
    const args = params.arguments ?? {};
    const wrong = checkArgs(tool.inputSchema, args);
    if (wrong || !isFields(args)) return failed(wrong);
    const control = new AbortController();
    live.set(id, control);
    const token = isFields(params._meta) ? params._meta.progressToken : undefined;
    let progress = 0;
    const tick = isId(token) ? setInterval(() => send({
      jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: token, progress: ++progress, message: 'mbrd is still working' },
    }), PROGRESS_MS) : undefined;
    try {
      const answer = await call(tool.name, args, control.signal);
      return control.signal.aborted ? null : answer;
    } catch (err) {
      return control.signal.aborted ? null : failed(err instanceof Error ? err.message : String(err));
    } finally {
      clearInterval(tick);
      live.delete(id);
    }
  }

  async function answer(id: Id, method: string, params: Fields): Promise<Fields | null> {
    if (method === 'initialize') {
      const asked = String(params.protocolVersion);
      return { protocolVersion: OLDER.includes(asked) ? asked : OLDER[0], capabilities: { tools: {} }, serverInfo: me, instructions: INSTRUCTIONS };
    }
    const modern = isModern(params);
    const dress = (result: Fields): Fields => (modern ? { ...result, resultType: 'complete', _meta: { [`${META}serverInfo`]: me } } : result);
    const kept = modern ? { ttlMs: LIST_TTL_MS, cacheScope: 'public' } : {};
    if (method === 'ping') return dress({});
    if (method === 'tools/list') return dress({ tools: TOOLS, ...kept });
    if (method === 'tools/call') {
      const got = await callTool(id, params);
      return got && dress({ content: got.content, ...(got.isError && { isError: true }) });
    }
    if (method === 'server/discover' && modern) {
      return dress({ supportedVersions: [...MODERN, ...OLDER], capabilities: { tools: {} }, instructions: INSTRUCTIONS, ...kept });
    }
    throw new RpcError(-32601, `Method not found: ${method}`);
  }

  const refuse = (id: Id | null, err: RpcError) =>
    send({ jsonrpc: '2.0', id, error: { code: err.code, message: err.message, ...(err.data && { data: err.data }) } });

  return line => {
    if (!line.trim()) return;
    let message: unknown;
    try { message = JSON.parse(line); } catch { refuse(null, new RpcError(-32700, 'Parse error')); return; }
    if (!isFields(message) || (typeof message.method !== 'string' && !('result' in message || 'error' in message))) {
      refuse(null, new RpcError(-32600, 'Invalid request'));
      return;
    }
    const { id, method } = message;
    // An answer to nothing this asked.
    if (typeof method !== 'string') return;
    const params = isFields(message.params) ? message.params : {};
    if (!isId(id)) {
      if (method === 'notifications/cancelled' && isId(params.requestId)) live.get(params.requestId)?.abort();
      return;
    }
    answer(id, method, params).then(
      // Null for a cancelled call, which is not answered.
      result => { if (result) send({ jsonrpc: '2.0', id, result }); },
      err => refuse(id, err instanceof RpcError ? err : new RpcError(-32603, String(err))),
    );
  };
}

/** The most one message may be: a page of pictures, with room. */
const LINE_MAX = 256 * 1024 * 1024;

/** Whole lines out of a stream's chunks. Answers false once a line passes the limit. */
export function lineReader(each: (line: string) => void): (chunk: string) => boolean {
  // Kept in pieces: joining on every chunk is quadratic over a picture.
  let held: string[] = [];
  let size = 0;
  return chunk => {
    const parts = chunk.split('\n');
    const rest = parts.pop() ?? '';
    for (const part of parts) {
      each(held.join('') + part);
      held = [];
      size = 0;
    }
    held.push(rest);
    size += rest.length;
    return size <= LINE_MAX;
  };
}

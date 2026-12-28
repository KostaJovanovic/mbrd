// The way in for an AI built into the browser (WebMCP): the tools of mcp-tools.ts,
// registered on the page. ui/mcp.ts runs the calls, as it does the desktop's. A page
// cannot read a file by its path, so whatever names one is left out here.

import { checkArgs, TOOLS } from './mcp-tools.ts';
import type { McpAnswer, McpCall, Schema, Tool } from './mcp-tools.ts';
import type { McpBridge } from './electron.ts';
import { platform } from './platform.ts';

type Execute = (args: unknown, more?: { signal?: AbortSignal }) => Promise<string>;

type Words = Pick<Tool, 'title' | 'description' | 'inputSchema'>;
/** The WebMCP draft's own shape of a tool. */
type DraftTool = {
  name: string, execute: Execute,
  naturalLanguageProperties: Words & { outputSchema: Schema, annotations: { effectHint: string, outputTrustHint: string } },
};
/** The shape Chrome and Edge have shipped so far. */
type FlatTool = Words & {
  name: string, execute: Execute,
  annotations: { readOnlyHint: boolean, consequentialHint: boolean, untrustedContentHint: boolean },
};

declare global {
  interface Window { toolManager?: { registerTool(tool: DraftTool): Promise<void> } }
  interface Document { modelContext?: { registerTool(tool: FlatTool): Promise<void> } }
}

const BY_PATH = new Set(['path', 'cover_path', 'merge']);

/** The tools whose words or needs change without paths. */
const HERE: Record<string, { description: string, required?: string[] }> = {
  open_board: { description: 'Open another board, by an id from list_boards. The one on screen is saved first.', required: ['id'] },
  delete_board: { description: 'Delete a board kept in this browser. Not the board that is open. The person approves this in mbrd first.' },
  add_cards: { description: 'Put cards on the board, with their connections and fences, as one undo step. Give each card one of: text, url, hex, sticker, document, board, fence.' },
  export_board: { description: 'Download the board as a file.' },
};

const withoutPaths = (schema: Schema): Schema => ({
  ...schema,
  ...(schema.properties && {
    properties: Object.fromEntries(Object.entries(schema.properties)
      .filter(([key]) => !BY_PATH.has(key)).map(([key, one]) => [key, withoutPaths(one)])),
  }),
  ...(schema.items && { items: withoutPaths(schema.items) }),
});

// shortcut: no pictures, so no `look`, until WebMCP can hand one over (its issue 41).
// As text one is a wall of base64, and the browser's AI sees the page anyway.
export const WEB_TOOLS: readonly Tool[] = TOOLS.filter(t => t.name !== 'look').map(t => {
  const here = HERE[t.name];
  const inputSchema = withoutPaths(t.inputSchema);
  return {
    ...t,
    description: here?.description ?? t.description,
    inputSchema: here?.required ? { ...inputSchema, required: here.required } : inputSchema,
  };
});

const words = ({ content }: McpAnswer) => content.map(c => (c.type === 'text' ? c.text
  : 'There is a picture too, which cannot be sent here. Bring the card on screen with show, and look at the page.')).join('\n');

/** The link for initMcp(), or null in a browser with no WebMCP. */
export function webMcpLink(): Pick<McpBridge, 'onCall' | 'onCancel' | 'attention'> | null {
  const { toolManager } = window;
  const { modelContext } = document;
  if (!toolManager && !modelContext) return null;

  let answer: (call: McpCall) => Promise<McpAnswer>;
  let cancel: (id: string) => void = () => {};

  const executeOf = (tool: Tool): Execute => async (given, { signal } = {}) => {
    const args = given ?? {};
    const wrong = checkArgs(tool.inputSchema, args);
    if (wrong) throw new Error(wrong);
    signal?.throwIfAborted();
    const id = crypto.randomUUID();
    signal?.addEventListener('abort', () => cancel(id), { once: true });
    // SAFETY: checkArgs() held it to a schema whose root is an object.
    const got = await answer({ id, tool: tool.name, args: args as McpCall['args'], files: {}, exists: false });
    if (got.isError) throw new Error(words(got));
    if (!got.file) return words(got);
    const { name, data } = got.file;
    await platform.files.write({ name }, new Blob([data]));
    return [JSON.stringify({ downloaded: name, bytes: data.byteLength }), words(got)].filter(Boolean).join('\n');
  };

  const register = (tool: Tool) => {
    const { name, title, description, inputSchema, annotations: { readOnlyHint, destructiveHint } } = tool;
    const execute = executeOf(tool);
    // What is on a board can be anybody's words, so every answer is marked untrusted.
    if (toolManager) {
      return toolManager.registerTool({
        name, execute,
        naturalLanguageProperties: {
          title, description, inputSchema, outputSchema: { type: 'string' },
          annotations: { effectHint: readOnlyHint ? 'none' : destructiveHint ? 'consequential' : 'modifies', outputTrustHint: 'untrusted' },
        },
      });
    }
    return modelContext!.registerTool({
      name, title, description, inputSchema, execute,
      annotations: { readOnlyHint, consequentialHint: destructiveHint, untrustedContentHint: true },
    });
  };

  return {
    onCall(fn) {
      answer = fn;
      for (const tool of WEB_TOOLS) {
        void (async () => register(tool))().catch(err => console.warn('[mbrd] the browser did not take a tool for its AI:', tool.name, err));
      }
    },
    onCancel(fn) { cancel = fn; },
    // The question is in the page the AI is working in.
    attention() {},
  };
}

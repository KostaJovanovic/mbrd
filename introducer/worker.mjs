// The introducer on Cloudflare: /meet/<room> is a WebSocket into that room's
// Durable Object, which runs room.mjs and stores nothing. It sleeps between
// notes (hibernation), so an open door costs nothing while nobody knocks.
// Put online with `wrangler deploy` in this folder, never by a push.

import { DurableObject } from 'cloudflare:workers';
import { hear, gone, newTag, ROOM } from './room.mjs';

/** A socket as room.mjs sees it. What it is survives a sleep in its attachment. */
const sock = ws => ({
  get tag() { return ws.deserializeAttachment(); },
  setTag: tag => ws.serializeAttachment(tag),
  send: text => { try { ws.send(text); } catch { /* closing */ } },
  close: (code, why) => { try { ws.close(code, why); } catch { /* closed */ } },
});

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch(request) {
    const { 0: theirs, 1: ours } = new WebSocketPair();
    ours.serializeAttachment(newTag());
    // Tagged with the room's name, which a woken object has no other way to know.
    this.ctx.acceptWebSocket(ours, [new URL(request.url).pathname.split('/').pop()]);
    return new Response(null, { status: 101, webSocket: theirs });
  }

  async webSocketMessage(ws, text) {
    const all = this.ctx.getWebSockets().map(one => (one === ws ? null : sock(one))).filter(Boolean);
    const me = sock(ws);
    await hear(this.ctx.getTags(ws)[0], [...all, me], me, text);
  }

  async webSocketClose(ws) {
    gone(this.ctx.getWebSockets().filter(one => one !== ws).map(sock), ws.deserializeAttachment());
  }

  async webSocketError(ws) { await this.webSocketClose(ws); }
}

export default {
  async fetch(request, env) {
    const room = /^\/meet\/([^/]+)$/.exec(new URL(request.url).pathname)?.[1] ?? '';
    if (!ROOM.test(room)) return new Response('Not found', { status: 404 });
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('A WebSocket is wanted here', { status: 426 });
    const { success } = await env.KNOCKS.limit({ key: request.headers.get('CF-Connecting-IP') ?? '' });
    if (!success) return new Response('Too many knocks', { status: 429 });
    return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(request);
  },
};

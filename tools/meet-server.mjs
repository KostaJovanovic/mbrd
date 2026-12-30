// web/ and the introducer on one local address, to host and join a board without
// Cloudflare: node tools/meet-server.mjs [port]. Runs the same room.mjs as the
// Worker over a small WebSocket server of its own, since nothing installed here
// has one. Loopback only: a phone reaches it with `adb reverse tcp:P tcp:P`,
// which also makes it localhost there, as the browser's encryption asks.

import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hear, gone, newTag, MAX_NOTE, ROOM } from '../introducer/room.mjs';
import { serve } from './web-server.mjs';

/** One frame to a browser: never masked, never in parts. */
function frame(op, body) {
  const n = body.length;
  const head = n < 126 ? Buffer.from([0x80 | op, n])
    : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255])
      : Buffer.concat([Buffer.from([0x80 | op, 127, 0, 0, 0, 0]), Buffer.from(Uint32Array.of(n).buffer).reverse()]);
  return Buffer.concat([head, body]);
}

/** Calls `on(op, body)` for each whole message; `fail()` for what is not one. */
function reader(on, fail) {
  let held = Buffer.alloc(0), parts = [], op = 0, size = 0;
  return chunk => {
    held = Buffer.concat([held, chunk]);
    while (held.length >= 2) {
      let n = held[1] & 127, at = 2;
      if (n === 126) { if (held.length < 4) return; n = held.readUInt16BE(2); at = 4; }
      else if (n === 127) { fail(); return; }
      if (!(held[1] & 128) || size + n > MAX_NOTE * 4) { fail(); return; }
      if (held.length < at + 4 + n) return;
      const mask = held.subarray(at, at + 4), body = Buffer.from(held.subarray(at + 4, at + 4 + n));
      for (let i = 0; i < n; i += 1) body[i] ^= mask[i & 3];
      const code = held[0] & 15, last = !!(held[0] & 128);
      held = held.subarray(at + 4 + n);
      if (code >= 8) { on(code, body); continue; }
      if (code) op = code;
      parts.push(body); size += n;
      if (last) { on(op, Buffer.concat(parts)); parts = []; size = 0; }
    }
  };
}

/** The local site and introducer; resolves to the server, as serve() does. */
export async function serveMeet(port = 0) {
  const server = await serve(port);
  /** @type {Map<string, Set<any>>} */
  const rooms = new Map();
  server.on('upgrade', (req, socket) => {
    const room = /^\/meet\/([^/?]+)$/.exec(req.url ?? '')?.[1] ?? '';
    const key = req.headers['sec-websocket-key'];
    if (!ROOM.test(room) || !key) { socket.end('HTTP/1.1 404 Not Found\r\n\r\n'); return; }
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '
      + createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64') + '\r\n\r\n');
    const all = rooms.get(room) ?? rooms.set(room, new Set()).get(room);
    const me = {
      tag: newTag(),
      setTag(tag) { me.tag = tag; },
      send(text) { if (!socket.destroyed) socket.write(frame(1, Buffer.from(text))); },
      close(code, why) { if (!socket.destroyed) socket.end(frame(8, Buffer.concat([Buffer.from([code >> 8, code & 255]), Buffer.from(why)]))); left(); },
    };
    const left = () => { if (!all.delete(me)) return; gone([...all], me.tag); if (!all.size) rooms.delete(room); };
    all.add(me);
    // In turn: hear() waits for a hash, and a note behind it must not pass it.
    let turn = Promise.resolve();
    socket.on('data', reader((op, body) => {
      if (op === 8) { socket.end(frame(8, body)); left(); return; }
      if (op === 9) { socket.write(frame(10, body)); return; }
      if (op !== 1) return;
      const text = body.toString();
      if (text === 'ping') { me.send('pong'); return; }
      turn = turn.then(() => (all.has(me) ? hear(room, [...all], me, text) : undefined));
    }, () => { socket.destroy(); left(); }));
    socket.on('close', left);
    socket.on('error', left);
  });
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = await serveMeet(Number(process.argv[2]) || 6290);
  console.log(`mbrd and its introducer on http://localhost:${server.address().port}/`);
}

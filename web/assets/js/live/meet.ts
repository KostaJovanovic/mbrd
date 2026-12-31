// The door: a WebSocket to the introducer, which passes sealed notes between a
// guest and the owner until they are connected to each other. Kept open and
// opened again by itself. Which introducer is used is said here and nowhere else.

import { isDesktop } from '../platform/platform.ts';
import { isRecord } from '../util.ts';

/** The introducer everybody uses (introducer/): `wss://` and a host, which must also be in `connect-src` in web/_headers. Empty hides Host. */
const INTRODUCER = 'wss://meet.mbrd.app';

/** A local server has an introducer of its own (tools/meet-server.mjs). */
const local = () => !isDesktop() && typeof location !== 'undefined' && location.hostname === 'localhost';

/** A test build of the phone app names one (mobile/tools/stage-web.mjs). */
const named = () => (typeof document === 'undefined' ? '' : document.querySelector<HTMLMetaElement>('meta[name="mbrd-meet"]')?.content ?? '');

const address = () => (local() ? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}` : named() || INTRODUCER);

/** Whether boards can be opened together here at all. */
export const canMeet = () => !!address() && typeof RTCPeerConnection === 'function' && !!globalThis.crypto?.subtle;

const PING_MS = 25_000, SLOWEST_MS = 15_000;

/** The introducer's own close codes (introducer/room.mjs). */
const REPLACED = 4001, REFUSED = 4003;

export type Door = {
  /** To one guest, or from a guest to the owner. Dropped while the door is shut. */
  send(sealed: string, to?: string): void,
  close(): void,
};

export type DoorEvents = {
  /** For a guest: whether the owner is there. For the owner: that the door is open. */
  open(ready: boolean): void,
  note(sealed: string, from: string): void,
  gone?(from: string): void,
  /** It will not be opened again: `replaced` is this board hosted from somewhere else. */
  shut(why: 'replaced' | 'refused'): void,
};

/** `hosting` is the owner's secret; without it this is a guest. */
export function openDoor(room: string, hosting: string | null, on: DoorEvents): Door {
  let ws: WebSocket | null = null, wait = 500, timer = 0, ping = 0, heard = 0, closed = false;
  const again = () => {
    clearInterval(ping);
    if (closed) return;
    timer = window.setTimeout(dial, wait);
    wait = Math.min(SLOWEST_MS, wait * 2);
  };
  function dial() {
    const mine = ws = new WebSocket(`${address()}/meet/${room}`);
    mine.onopen = () => {
      heard = Date.now();
      mine.send(JSON.stringify(hosting ? { as: 'host', secret: hosting } : { as: 'guest' }));
      ping = window.setInterval(() => {
        // Two pings with no answer: the line is dead and nobody has said so.
        if (Date.now() - heard > PING_MS * 2.5) mine.close(); else mine.send('ping');
      }, PING_MS);
    };
    mine.onmessage = e => {
      heard = Date.now();
      if (e.data === 'pong' || typeof e.data !== 'string') return;
      let said: unknown;
      try { said = JSON.parse(e.data); } catch { return; }
      if (!isRecord(said)) return;
      if (said.up === true || typeof said.host === 'boolean') { wait = 500; on.open(said.up === true || said.host === true); }
      else if (typeof said.m === 'string') on.note(said.m, typeof said.from === 'string' ? said.from : '');
      else if (typeof said.gone === 'string') on.gone?.(said.gone);
    };
    mine.onclose = e => {
      if (ws !== mine) return;
      if (e.code === REPLACED || e.code === REFUSED) {
        closed = true;
        clearInterval(ping);
        on.shut(e.code === REPLACED ? 'replaced' : 'refused');
      } else {
        again();
      }
    };
  }
  dial();
  return {
    send: (sealed, to) => { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(to ? { to, m: sealed } : { m: sealed })); },
    close() {
      closed = true;
      clearTimeout(timer);
      clearInterval(ping);
      ws?.close();
    },
  };
}

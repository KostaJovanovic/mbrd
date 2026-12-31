// The direct connection between the owner and one guest (WebRTC). Two are tried
// at once: some home routers only let one through when the owner's side knocks
// first, others only the other way round (research/multiplayer-2026-12-30.md), so in
// each a different side waits a moment. The owner keeps whichever opens first.

import { isRecord } from '../util.ts';
import type { FileHead, Note } from './protocol.ts';

/** Says each side its own address on the internet. Nothing of a board goes there. */
const STUN = 'stun:stun.cloudflare.com:3478';

/** How long the side that knocks second waits. */
const LATE_MS = 600;
const GIVE_UP_MS = 20_000;
const BEAT_MS = 5000, SILENT_MS = 16_000;

/** Characters in one message, at most three bytes each, under every browser's limit. */
const PART = 15_000;
const BYTES = 16 * 1024;
/** A file is read this much at a time: one read for each message is slower than the line. */
const BLOCK = 1024 * 1024;
/** Waiting to leave before more is handed over: enough for a fast line, and no memory full of it. */
const FULL = 4 * 1024 * 1024;
/** The longest message and the biggest file taken in. */
const MAX_TEXT = 200_000_000, MAX_FILE = 8 * 1024 ** 3;
/** Parts put together at a time, so that a long film is not all in memory. */
const HEAP = 4 * 1024 * 1024;

export type Link = {
  /** In order and none lost. */
  say(message: unknown): void,
  /** Now or never. */
  point(text: string): void,
  /** One after the other, behind nothing else. */
  file(head: FileHead, blob: Blob): void,
  /** After what is waiting has gone, when `soon`. */
  close(soon?: boolean): void,
};

export type LinkEvents = {
  heard(text: string): void,
  pointed(text: string): void,
  file?(head: FileHead, blob: Blob): void,
  /** Whether a file is wanted, asked before any of it is kept. */
  takes?(head: FileHead): boolean,
  /** Once, however it ended, unless closed from here. */
  lost(): void,
};

/** Sends in turn, waiting while the channel is full. */
function pump(ch: RTCDataChannel) {
  const queue: (() => string | Promise<ArrayBuffer>)[] = [];
  let running = false;
  ch.bufferedAmountLowThreshold = FULL / 2;
  const run = async () => {
    if (running) return;
    running = true;
    const room = async () => {
      while (ch.bufferedAmount > FULL && ch.readyState === 'open') await new Promise<void>(go => {
        const on = () => { ch.removeEventListener('bufferedamountlow', on); ch.removeEventListener('close', on); go(); };
        ch.addEventListener('bufferedamountlow', on);
        ch.addEventListener('close', on);
      });
      return ch.readyState === 'open';
    };
    while (queue.length && await room()) {
      const made = queue.shift()!();
      if (typeof made === 'string') { ch.send(made); continue; }
      const block = await made;
      for (let i = 0; i < block.byteLength && await room(); i += BYTES) ch.send(new Uint8Array(block, i, Math.min(BYTES, block.byteLength - i)));
    }
    running = false;
  };
  // The three open one after another, and the first is spoken on at once.
  ch.addEventListener('open', () => { void run(); });
  return { add(part: typeof queue[number]) { queue.push(part); void run(); }, idle: () => !queue.length && !ch.bufferedAmount };
}

function open(pc: RTCPeerConnection, chans: { say: RTCDataChannel, point: RTCDataChannel, file: RTCDataChannel }, on: LinkEvents): Link {
  let over = false, heardAt = Date.now();
  const words = pump(chans.say), files = pump(chans.file);
  const say = (message: unknown) => {
    const text = JSON.stringify(message);
    // 0 is a whole message or the last of one, 1 is a part with more behind it.
    for (let i = 0; i < text.length; i += PART) {
      const part = (i + PART < text.length ? '1' : '0') + text.slice(i, i + PART);
      words.add(() => part);
    }
  };
  const end = (tell: boolean) => {
    if (over) return;
    over = true;
    clearInterval(beat);
    pc.onconnectionstatechange = null;
    pc.close();
    if (tell) on.lost();
  };
  const beat = setInterval(() => {
    if (Date.now() - heardAt > SILENT_MS) end(true); else say({ t: 'beat' });
  }, BEAT_MS);

  let parts: string[] = [], size = 0;
  chans.say.onmessage = e => {
    heardAt = Date.now();
    if (over || typeof e.data !== 'string') return;
    size += e.data.length;
    if (size > MAX_TEXT) { end(true); return; }
    parts.push(e.data.slice(1));
    if (e.data[0] === '1') return;
    const text = parts.join('');
    parts = []; size = 0;
    on.heard(text);
  };
  chans.point.onmessage = e => { if (!over && typeof e.data === 'string') on.pointed(e.data); };
  let head: FileHead | null = null, bytes: (ArrayBuffer | Blob)[] = [], loose = 0, got = 0;
  chans.file.onmessage = e => {
    heardAt = Date.now();
    if (over) return;
    if (typeof e.data === 'string') { head = readHead(e.data); if (head && on.takes && !on.takes(head)) head = null; bytes = []; got = loose = 0; }
    else if (head && e.data instanceof ArrayBuffer) {
      bytes.push(e.data);
      got += e.data.byteLength;
      loose += e.data.byteLength;
      if (loose > HEAP) { bytes = [new Blob(bytes)]; loose = 0; }
    }
    if (!head || got < head.size) return;
    // More than was said is not that file.
    if (got === head.size) on.file?.(head, new Blob(bytes, { type: head.mime }));
    head = null; bytes = [];
  };
  chans.say.onclose = () => end(true);
  pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' || pc.connectionState === 'closed') end(true); };

  return {
    say,
    point(text) { if (!over && chans.point.readyState === 'open' && chans.point.bufferedAmount < 4096) chans.point.send(text); },
    file(what, blob) {
      files.add(() => JSON.stringify(what));
      for (let i = 0; i < blob.size; i += BLOCK) files.add(() => blob.slice(i, i + BLOCK).arrayBuffer().catch(() => new ArrayBuffer(0)));
    },
    close(soon = false) {
      if (!soon) { end(false); return; }
      const until = Date.now() + 1000;
      const wait = setInterval(() => { if (words.idle() || Date.now() > until) { clearInterval(wait); setTimeout(end, 100, false); } }, 50);
    },
  };
}

function readHead(text: string): FileHead | null {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return null; }
  if (!isRecord(raw) || !Array.isArray(raw.as) || typeof raw.size !== 'number' || !(raw.size > 0) || raw.size > MAX_FILE) return null;
  const as = raw.as.filter((h): h is string => typeof h === 'string' && /^[0-9a-f]{64}$/.test(h));
  const word = (v: unknown) => (typeof v === 'string' ? v.slice(0, 260) : '');
  return as.length ? { as, size: raw.size, mime: word(raw.mime), ext: word(raw.ext), name: word(raw.name), ...(raw.full === true ? { full: true as const } : null) } : null;
}

export type Pairing = {
  /** A note from the other side about one of the two. */
  take(note: Record<string, unknown>): void,
  stop(): void,
};

/** Some phone networks use a new outside port for each place they talk to, one after
 *  another, so what comes from the other side comes from a little past the port it was told. */
const MORE_PORTS = 16;

/** An address of the other side's, and with one on the internet the ports after it. */
export function nearby(c: RTCIceCandidateInit): RTCIceCandidateInit[] {
  const [, head, port, tail] = /^(candidate:\S+ \d+ udp \d+ \S+ )(\d+)( typ srflx.*)$/i.exec(c.candidate ?? '') ?? [];
  if (!port) return [c];
  return [c, ...Array.from({ length: MORE_PORTS }, (_, i) => Number(port) + i + 1).filter(p => p < 65536).map(p => ({ ...c, candidate: head + p + tail }))];
}

/**
 * Connect to the other side. `tell` sends a note to it, `made` gets the link:
 * on the owner's side the first that opens, on the guest's the one the owner
 * then speaks on, whose first words are handed over by `heard`.
 */
export function connect(owner: boolean, tell: (note: Note) => void, on: LinkEvents, made: (link: Link) => void, failed: () => void): Pairing {
  let done = false;
  const tries = [0, 1].map(n => {
    const pc = new RTCPeerConnection({ iceServers: [{ urls: STUN }] });
    // Agreed beforehand by number, so neither side waits to be told of them.
    const chans = {
      say: pc.createDataChannel('say', { negotiated: true, id: 0 }),
      point: pc.createDataChannel('point', { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 }),
      file: pc.createDataChannel('file', { negotiated: true, id: 2 }),
    };
    chans.file.binaryType = 'arraybuffer';
    // Addresses are used only once the description they belong to is in, and the
    // side that is second in this try holds them back a moment more.
    const late = (n === 0) === owner ? LATE_MS : 0;
    let ready = false;
    const held: RTCIceCandidateInit[] = [];
    const add = (c: RTCIceCandidateInit) => { for (const one of nearby(c)) pc.addIceCandidate(one).catch(() => {}); };
    const described = () => setTimeout(() => { ready = true; for (const c of held.splice(0)) add(c); }, late);
    pc.onicecandidate = e => { if (e.candidate?.candidate) tell({ t: 'ice', n, c: e.candidate.toJSON() }); };
    const keep = () => {
      if (done) return null;
      done = true;
      clearTimeout(timer);
      for (const t of tries) if (t.pc !== pc) t.pc.close();
      return open(pc, chans, on);
    };
    if (owner) {
      chans.say.onopen = () => { const link = keep(); if (link) made(link); };
      void pc.setLocalDescription().then(() => tell({ t: 'sdp', n, sdp: pc.localDescription!.sdp })).catch(() => {});
    } else {
      chans.say.onmessage = first => {
        const link = keep();
        if (!link) return;
        made(link);
        // open() listens from here on, and this was the first of it.
        chans.say.onmessage?.(first);
      };
    }
    return {
      pc,
      async take(note: Record<string, unknown>) {
        if (note.t === 'sdp' && typeof note.sdp === 'string') {
          await pc.setRemoteDescription({ type: owner ? 'answer' : 'offer', sdp: note.sdp });
          if (!owner) {
            await pc.setLocalDescription();
            tell({ t: 'sdp', n, sdp: pc.localDescription!.sdp });
          }
          described();
        } else if (note.t === 'ice' && isRecord(note.c)) {
          if (ready) add(note.c); else held.push(note.c);
        }
      },
    };
  });
  const stop = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    for (const t of tries) t.pc.close();
  };
  const timer = setTimeout(() => { if (!done) { stop(); failed(); } }, GIVE_UP_MS);
  return {
    take: note => { if (!done) tries[note.n === 1 ? 1 : 0].take(note).catch(err => console.warn('[mbrd] a connection note was refused:', err)); },
    stop,
  };
}

// Embed players for YouTube and Spotify. Nothing loads until the user clicks;
// the choice is not remembered. IDs are validated before reaching the iframe src.
// Uses youtube-nocookie.com; the referrer is withheld where the player allows
// it (Spotify) and trimmed to the bare origin where it does not (YouTube).

import { byId, snapshotGeom, applyGeom, commitGeom } from '../state.ts';
import type { Item } from '../board-model.ts';
import { hasOwn, svgEl } from '../util.ts';
import { BRANDS } from './brands.ts';
import { followEmbed } from './embed-player.ts';
import { bareHost } from './links.ts';

export type EmbedSpec = {
  provider: 'youtube' | 'spotify';
  src: string;
  page: string;
  title: string;
  label: string;
  hint: string;
  allow: string;
  // The narrowest the frame may be, below which the player scrolls sideways
  // across an origin no stylesheet of ours reaches. 0 when fluid.
  minWidth: number;
  // The player's own height in CSS px at a frame width.
  playerHeight: (w: number) => number;
  // What the canvas card draws round the player; the Feed adds none.
  chrome: number;
};

// The canvas card's furniture round the frame in CSS px: padding, the name
// strip and its gap (cards.css). Spotify's is measured: at 48 the player's
// bottom was clipped.
const YT_CHROME = 50;
const SP_CHROME = 58;

const YT_ID = /^[\w-]{11}$/;

export function youTubeId(u: URL | null | undefined): string | null {
  if (!u) return null;
  const host = bareHost(u);
  let id = null;
  if (host === 'youtu.be') {
    id = u.pathname.slice(1);
  } else if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com'
             || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') id = u.searchParams.get('v');
    else if (u.pathname.startsWith('/shorts/')) id = u.pathname.slice(8);
    else if (u.pathname.startsWith('/embed/')) id = u.pathname.slice(7);
  }
  if (id) id = id.split('/')[0];
  return id && YT_ID.test(id) ? id : null;
}

/** A day: past it a start time is a typo, not a place in a video. */
const YT_START_MAX = 86400;

/**
 * Where a YouTube link starts, in whole seconds, or 0. Read from `t` or
 * `start`, in the shapes YouTube writes: `90`, `90s`, `1m30s`, `1h2m3s`.
 * Anything else is 0, since this number is written into the player's src.
 */
function youTubeStart(u: URL | null | undefined): number {
  const raw = u?.searchParams.get('t') ?? u?.searchParams.get('start') ?? '';
  const m = /^(?:(\d{1,2})h)?(?:(\d{1,4})m)?(?:(\d{1,6})s?)?$/.exec(raw);
  if (!raw || !m) return 0;
  const s = Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
  return s > 0 && s < YT_START_MAX ? s : 0;
}

const SP_ID = /^[A-Za-z0-9]{22}$/;

// Heights match the two layouts the Spotify player picks from its box.
const SPOTIFY = {
  track: 152,
  episode: 152,
  album: 352,
  playlist: 352,
  artist: 352,
  show: 352,
};

type SpotifyKind = keyof typeof SPOTIFY;
const isSpotifyKind = (k: string): k is SpotifyKind => hasOwn(SPOTIFY, k);

// Strips /intl-xx/, /embed, /embed-podcast prefixes before extracting kind/id.
export function spotifyRef(u: URL | null | undefined): { kind: SpotifyKind; id: string } | null {
  if (!u) return null;
  const host = bareHost(u);
  if (host !== 'open.spotify.com' && host !== 'play.spotify.com') return null;
  const parts = u.pathname.split('/').filter(Boolean);
  while (parts.length && (/^intl-[a-z]{2,3}$/i.test(parts[0]) || parts[0] === 'embed' || parts[0] === 'embed-podcast')) {
    parts.shift();
  }
  const [kind, id] = parts;
  if (!kind || !isSpotifyKind(kind) || !id || !SP_ID.test(id)) return null;
  return { kind, id };
}

export function embedFor(u: URL | null | undefined): EmbedSpec | null {
  const yt = youTubeId(u);
  if (yt) {
    const start = youTubeStart(u);
    return {
      provider: 'youtube',
      // enablejsapi: it answers embed-player.ts.
      src: `https://www.youtube-nocookie.com/embed/${yt}?enablejsapi=1${start ? `&start=${start}` : ''}`,
      page: `https://www.youtube.com/watch?v=${yt}${start ? `&t=${start}s` : ''}`,
      title: 'YouTube video player',
      label: 'Watch here',
      hint: 'Loads the player from YouTube. Nothing is requested until you press this.',
      allow: 'accelerometer; encrypted-media; picture-in-picture; fullscreen',
      minWidth: 0,
      playerHeight: w => Math.round(w * 9 / 16),
      chrome: YT_CHROME,
    };
  }

  const sp = spotifyRef(u);
  if (sp) {
    return {
      provider: 'spotify',
      // No theme parameter: `theme=0` forces the dark variant.
      src: `https://open.spotify.com/embed/${sp.kind}/${sp.id}`,
      page: `https://open.spotify.com/${sp.kind}/${sp.id}`,
      title: `Spotify ${sp.kind} player`,
      label: 'Listen here',
      hint: 'Loads the player from Spotify. Nothing is requested until you press this.',
      allow: 'encrypted-media; clipboard-write; picture-in-picture; fullscreen',
      // The compact player scrolls sideways under about 340px.
      minWidth: 340,
      playerHeight: () => SPOTIFY[sp.kind],
      chrome: SP_CHROME,
    };
  }

  return null;
}

// Extracts src from a pasted <iframe> via regex (never parsed as HTML).
export function iframeURL<T>(text: unknown, parse: (raw: string) => T): T | null {
  const s = String(text ?? '').trim();
  if (!/^<iframe[\s>]/i.test(s)) return null;
  const m = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(s);
  const raw = m && (m[1] ?? m[2]);
  if (!raw) return null;
  return parse(raw.replace(/&amp;/gi, '&'));
}

// The offer chip without behaviour, for the canvas card and the Feed tile.
// `label` is the song title once the card has one.
export function offerButton(spec: EmbedSpec, label: string = spec.label): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'embed-go';
  btn.dataset.provider = spec.provider;
  btn.title = spec.hint;
  btn.append(glyph(spec.provider), text(label));
  return btn;
}

// `onPlay` is how title and cover get fetched (embed-meta.ts): only once the
// press has chosen to contact the provider.
export function embedOffer(
  item: Item, spec: EmbedSpec, card: HTMLElement, onPlay: () => void = () => {},
): HTMLButtonElement {
  const title = typeof item.meta?.title === 'string' && item.meta.title ? item.meta.title : spec.label;
  const btn = offerButton(spec, title);
  btn.addEventListener('click', e => {
    e.preventDefault();
    e.stopPropagation();
    // Swap DOM before fitToPlayer: the geom emit could rebuild the card.
    card.classList.add('has-embed');
    // Keep the title row: it is the only drag handle once the frame is in.
    for (const el of [...card.children]) {
      if (!el.classList.contains('embed-title')) el.remove();
    }
    card.append(frameFor(spec, item));
    fitToPlayer(item.id, spec);
    onPlay();
  });
  return btn;
}

// The horizontal padding a card draws around the frame: --card-pad-x, both
// sides (cards.css). The frame's minimum width plus this is the card's minimum.
const CARD_PAD_X = 32;

// The smallest a card holding this player may be, in world units:
// canvas/input.ts holds a resize to it, and fitToPlayer grows a card to it.
export function embedFloor(spec: EmbedSpec): { w: number; h: number } {
  const w = spec.minWidth + CARD_PAD_X;
  return { w, h: spec.playerHeight(w - CARD_PAD_X) + spec.chrome };
}

// Fit the card to the player, never narrowing it. Undoable.
function fitToPlayer(itemId: string, spec: EmbedSpec) {
  const it = byId(itemId);
  if (!it) return;
  const w = Math.max(it.w, spec.minWidth + CARD_PAD_X);
  const h = spec.playerHeight(w - CARD_PAD_X) + spec.chrome;
  if (Math.abs(it.w - w) < 2 && Math.abs(it.h - h) < 2) return;
  const before = snapshotGeom([itemId]);
  applyGeom([{ id: itemId, x: it.x, y: it.y, w, h, rot: it.rot, z: it.z }]);
  commitGeom('Fit the player', before);
}

/** `start`: it plays by itself, for a frame too small for its own play button. */
export function frameFor(spec: EmbedSpec, item: Item, start = false): HTMLIFrameElement {
  const frame = document.createElement('iframe');
  frame.className = 'embed-frame';
  frame.dataset.provider = spec.provider;
  frame.src = spec.src;
  frame.title = spec.title;
  frame.loading = 'lazy';
  // YouTube rejects a referrer-less embed (error 153), so it gets the bare
  // origin, never the path or hash. Spotify keeps no-referrer.
  frame.referrerPolicy = spec.provider === 'youtube' ? 'origin' : 'no-referrer';
  frame.allow = start ? `${spec.allow}; autoplay` : spec.allow;
  frame.allowFullscreen = true;
  // allow-same-origin is the frame's origin, not ours, and neither player starts
  // without it. allow-popups: the player's own outbound link, which mbrd cannot
  // guard and would otherwise be a dead click.
  frame.setAttribute('sandbox',
    'allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox');
  followEmbed(frame, spec.provider === 'youtube', item, start);
  return frame;
}

function text(s: string) {
  const el = document.createElement('span');
  el.textContent = s;
  return el;
}

// Spotify's own green, on the mark in the offer chip only.
const SPOTIFY_GREEN = '#1ed760';

function glyph(provider: EmbedSpec['provider']) {
  const spotify = provider === 'spotify';
  const svg = svgEl('svg', { 'aria-hidden': 'true', viewBox: spotify ? '0 0 24 24' : '0 0 16 16' });
  svg.append(svgEl('path', spotify
    ? { d: BRANDS.spotify.path, fill: SPOTIFY_GREEN }
    : { d: 'M5 3.4v9.2L13 8z', fill: 'currentColor' }));
  return svg;
}

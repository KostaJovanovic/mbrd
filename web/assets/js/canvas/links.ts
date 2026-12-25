// Link addresses: whether a string is one, and a link's default name. No
// imports, so asking "is this a link?" loads no renderers (the card itself is
// linkDraft() in renderers.ts).

/**
 * The parsed URL if the whole string is an http(s) link, else null. No guessing
 * a scheme (that rewrites what somebody wrote) and no whitespace. The two-scheme
 * allowlist is a security rule: `javascript:`, `data:` and `file:` must never
 * reach an href.
 */
export function linkURL(text: unknown): URL | null {
  const s = String(text ?? '').trim();
  if (!s || /\s/.test(s)) return null;
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  return u.hostname ? u : null;
}

/** For an address typed into a link box: prepends `https://` if it has no scheme. */
export function linkTyped(text: string): URL | null {
  const direct = linkURL(text);
  if (direct) return direct;
  // Already has a scheme (including mailto: etc.) — don't double-prefix.
  return /^[a-z][a-z0-9+.-]*:/i.test(text.trim()) ? null : linkURL('https://' + text.trim());
}

/** A link's host without `www.`. */
export const bareHost = (u: URL) => u.hostname.replace(/^www\./, '');

/** The name before a rename: the host, or the game or subreddit read off a
 *  Steam or Reddit path. Fetches nothing. */
export function smartLinkName(u: URL): string {
  return steamGame(u) ?? redditSub(u) ?? bareHost(u);
}

// The slug after /app/<id>/, capped so the chip stays inside the card.
function steamGame(u: URL): string | null {
  const host = bareHost(u);
  if (host !== 'store.steampowered.com' && host !== 'steamcommunity.com') return null;
  const m = /\/app\/\d+\/([^/]+)/.exec(u.pathname);
  if (!m) return null;
  try { return decodeURIComponent(m[1]).replace(/[_+]/g, ' ').trim().slice(0, 20); }
  catch { return m[1].replace(/[_+]/g, ' ').slice(0, 20); }
}

function redditSub(u: URL): string | null {
  const host = u.hostname.replace(/^(www|old|new|np)\./, '');
  if (host !== 'reddit.com') return null;
  const m = /^\/r\/([^/]+)/i.exec(u.pathname);
  return m ? `r/${m[1]}` : null;
}

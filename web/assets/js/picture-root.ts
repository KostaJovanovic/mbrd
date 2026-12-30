// The root element a picture of the board takes its colours from: the page's own,
// except under Force dark mode (ui/scheme.ts), which must not reach an export or a
// board's preview. Then it is an empty hidden frame's, with the app's stylesheets and
// the board's own look on it. Base layer: ui/appearance.ts hands the look in.

/** The board's own scheme, and its pigments as worn in it. */
export type OwnLook = { dark: boolean, pigments: Record<string, string> };

/** The board's own look, or null while the page already wears it. */
let ownLook: () => OwnLook | null = () => null;
export function setOwnLook(fn: () => OwnLook | null) { ownLook = fn; }

let frame: Promise<HTMLElement> | null = null;
let framed: HTMLElement | null = null;

/** The frame's root, once every stylesheet is in it. */
async function makeFrame(): Promise<HTMLElement> {
  const el = document.createElement('iframe');
  el.setAttribute('aria-hidden', 'true');
  el.tabIndex = -1;
  // The window's size, so its media queries answer as the page's do.
  el.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0;visibility:hidden;pointer-events:none;z-index:-1';
  // Firefox swaps the first document for another as it loads.
  await new Promise<void>(ok => {
    el.addEventListener('load', () => ok(), { once: true });
    document.body.append(el);
  });
  const doc = el.contentDocument;
  if (!doc) throw new Error('no document in the frame');
  await Promise.all([...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].map(sheet =>
    new Promise<void>(ok => {
      const link = doc.createElement('link');
      link.rel = 'stylesheet';
      link.onload = link.onerror = () => ok();
      link.href = sheet.href;
      doc.head.append(link);
    })));
  // Its tokens change at once, with no fade (tokens.css).
  doc.documentElement.classList.add('is-swapping');
  return doc.documentElement;
}

/** Before a picture is drawn: the page's look onto the frame, with the board's own scheme. */
export async function readyPictureRoot(): Promise<void> {
  if (!ownLook()) return;
  frame ??= makeFrame();
  try {
    framed = await frame;
  } catch (err) {
    frame = null;
    console.warn('[mbrd] pictures take the colours on screen:', err);
    return;
  }
  const own = ownLook();
  if (!own) return;
  const page = document.documentElement;
  for (const { name } of [...framed.attributes]) if (name.startsWith('data-') || name === 'style') framed.removeAttribute(name);
  for (const { name, value } of page.attributes) if (name.startsWith('data-') || name === 'lang') framed.setAttribute(name, value);
  for (const prop of page.style) framed.style.setProperty(prop, page.style.getPropertyValue(prop));
  delete framed.dataset.amoled;
  if (own.dark) framed.dataset.scheme = 'dark';
  else delete framed.dataset.scheme;
  for (const [key, value] of Object.entries(own.pigments)) framed.style.setProperty(key, value);
}

/** Whose attributes and tokens a picture is drawn with. After readyPictureRoot(). */
export const pictureRoot = (): HTMLElement => (ownLook() && framed) || document.documentElement;

/** readToken() (util.ts) for a picture. */
export const pictureToken = (name: string) =>
  getComputedStyle(pictureRoot()).getPropertyValue(name).trim();

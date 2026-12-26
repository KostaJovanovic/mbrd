// The Get the app box (#app-box): the file for the system it is opened on, the
// others under More, and on an iPhone or iPad the way onto the Home Screen. A
// release file's name carries its version, so the addresses are asked of GitHub
// as the box opens. Until it answers, or if it cannot, a link opens the page of
// the latest release. Reaches document only inside openGetApp().

import { openModal } from './dialog.ts';
import { setMarked } from './wordmark.ts';

/** Every app's download page. desktop/updates.ts opens the same page. */
export const RELEASES = 'https://github.com/KostaJovanovic/mbrd/releases/latest';
/** Not only the latest: a release can be for Windows and Android alone (save.bat release). */
const API = 'https://api.github.com/repos/KostaJovanovic/mbrd/releases?per_page=30';
const DOWNLOADS = 'https://github.com/KostaJovanovic/mbrd/releases/download/';

export type System = 'windows' | 'mac' | 'linux' | 'android' | 'iphone' | 'ipad' | '';

/** The files of a release, named as .github/workflows/release.yml names them. */
export const FILES: readonly { system: System, label: string, name: RegExp }[] = [
  { system: 'windows', label: 'Windows', name: /^mbrd-Windows-[\d.]+\.exe$/ },
  { system: 'mac', label: 'macOS', name: /^mbrd-mac-universal-[\d.]+\.dmg$/ },
  { system: 'linux', label: 'Linux', name: /^mbrd-linux-x64-[\d.]+\.AppImage$/ },
  { system: 'linux', label: 'Linux (.deb)', name: /^mbrd-linux-x64-[\d.]+\.deb$/ },
  { system: 'android', label: 'Android', name: /^mbrd-android-[\d.]+\.apk$/ },
];

/** The system a user agent names, or '' for one with no app. An iPad says it is a Mac, one with a touch screen. */
export function systemOf(ua: string, touchPoints = 0): System {
  if (/Android/.test(ua)) return 'android';
  if (/iPhone|iPod/.test(ua)) return 'iphone';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1)) return 'ipad';
  if (/Windows/.test(ua)) return 'windows';
  if (/Macintosh/.test(ua)) return 'mac';
  return /Linux/.test(ua) ? 'linux' : '';
}

type Release = { prerelease?: boolean, assets?: { name?: string, browser_download_url?: string }[] };

/** The address of each of FILES in the newest release that has it, or '' for one in none. */
export function fileLinks(releases: Release[]): string[] {
  const assets = releases.filter(r => !r.prerelease).flatMap(r => r.assets ?? []);
  return FILES.map(({ name }) => {
    const url = assets.find(a => name.test(a.name ?? ''))?.browser_download_url ?? '';
    return url.startsWith(DOWNLOADS) ? url : '';
  });
}

/** Whether this is the website put on an iPhone's Home Screen, which is all the app there is for one. */
export const onHomeScreen = () => typeof navigator !== 'undefined' && 'standalone' in navigator && navigator.standalone === true;

const WHY = 'The app keeps every board as a file on your device, so clearing your browser can’t lose it, and it handles all files faster.';
const WHY_HOME = 'On the Home Screen mbrd opens full screen, like any app, and Safari won’t delete your boards after a week without a visit.';

export async function openGetApp(): Promise<void> {
  const box = document.getElementById('app-box');
  const why = document.getElementById('app-why');
  const steps = document.getElementById('app-steps');
  const hold = document.getElementById('app-hold');
  const main = document.getElementById('app-main');
  const more = document.getElementById('app-more');
  const rest = document.querySelector('#app-rest > div');
  if (!(box instanceof HTMLDialogElement) || !why || !steps || !hold || !main || !more || !rest || box.open) return;

  const ua = navigator.userAgent;
  const system = systemOf(ua, navigator.maxTouchPoints);
  const home = system === 'iphone' || system === 'ipad';
  const first = FILES.findIndex(f => f.system === system);

  const links = FILES.map(({ label }, i) => {
    const a = document.createElement('a');
    a.className = i === first ? 'primary' : 'credits-row';
    a.textContent = i === first ? `Download for ${label}` : label;
    a.href = RELEASES;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  });
  setMarked(why, home ? WHY_HOME : WHY);
  steps.hidden = !home;
  // Safari on an iPhone alone hides Share there: other browsers, and an iPad, have it in sight.
  hold.hidden = system !== 'iphone' || /(Cri|Fx|Edgi)OS/.test(ua);
  main.hidden = first < 0;
  main.replaceChildren(...links.filter((_, i) => i === first));
  rest.replaceChildren(...links.filter((_, i) => i !== first));

  // The motion is dialog.css's, read off the attribute.
  const show = (open: boolean) => more.setAttribute('aria-expanded', String(open));
  // With nothing to put first, the list is the answer.
  more.hidden = first < 0 && !home;
  show(more.hidden);

  const closed = openModal(box, (signal, close) => {
    more.addEventListener('click', () => show(more.getAttribute('aria-expanded') !== 'true'), { signal });
    for (const a of links) a.addEventListener('click', () => close(), { signal });
    fetch(API, { signal })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(releases => fileLinks(releases).forEach((url, i) => {
        if (!url) return;
        links[i].href = url;
        // A file leaves the page where it is, and a new tab for it would stay empty.
        links[i].removeAttribute('target');
      }))
      .catch(() => { /* the links open the release page */ });
  });
  await closed;
}

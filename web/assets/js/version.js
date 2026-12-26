// Stamped by save.bat on every commit - do not edit these two lines by hand.
export const COMMIT_COUNT = 963;
export const VERSION = '1.0';

// Commits crowned as major releases, ascending. `save.bat crown "message"`
// appends the commit it makes; save.bat reads the list from here, so there is
// no second copy of it. Keep it on one line - the crown finds it by regex.
// Empty until the maintainer says 1.0 has launched.
export const RELEASE_COMMITS = [];

/**
 * The version a commit count reads as. With nothing crowned yet, 1.0: it is
 * being finished, and stays 1.0 until it launches. After a crown, the commits
 * before the first read 0.<count>, and later ones <major>.<commits since it> in
 * three digits, so 1.005 is the fifth after 1.0 and its installers say 1.5.0
 * (desktop/scripts/version.mjs).
 */
export function versionLabel(n = COMMIT_COUNT, releases = RELEASE_COMMITS) {
  if (!releases.length) return '1.0';
  let major = 0, base = 0;
  for (const r of releases) {
    if (n >= r) { major++; base = r; } else break;
  }
  if (major === 0) return '0.' + String(n).padStart(2, '0');
  return major + '.' + (n === base ? '0' : String(n - base).padStart(3, '0'));
}

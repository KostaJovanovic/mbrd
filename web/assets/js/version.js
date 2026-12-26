// Stamped by save.bat on every commit - do not edit these two lines by hand.
export const COMMIT_COUNT = 1000;
export const VERSION = '1.0.34';

// Commits that are full releases (X.0.0), and the ones a push was made with
// (X.Y.0), ascending. `save.bat crown "message"` appends to the first and every
// push to the second; save.bat reads the lists from here, so there is no second
// copy. Keep each on one line - save.bat finds it by regex.
export const RELEASE_COMMITS = [966];
export const MIDDLE_COMMITS = [];

/**
 * The version a commit count reads as: <full>.<middle>.<commits since the last
 * of either>. A full release starts both later numbers again, a push the last.
 * It is semver as it stands, which the installers need.
 */
export function versionLabel(n = COMMIT_COUNT, releases = RELEASE_COMMITS, middles = MIDDLE_COMMITS) {
  const full = releases.filter(r => r <= n);
  const start = full.at(-1) ?? 0;
  const middle = middles.filter(r => r > start && r <= n);
  return `${full.length}.${middle.length}.${n - (middle.at(-1) ?? start)}`;
}

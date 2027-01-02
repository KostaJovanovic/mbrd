// Stamped by save.bat on every commit - do not edit these two lines by hand.
export const COMMIT_COUNT = 1145;
export const VERSION = '1.1.10';

// Commits that are full releases (X.0.0), and middle ones (X.Y.0), ascending.
// `save.bat crown "message"` appends to the first and its option 8 to the second;
// save.bat reads the lists from here, so there is no second copy. Keep each on
// one line - save.bat finds it by regex.
export const RELEASE_COMMITS = [1034];
export const MIDDLE_COMMITS = [1135];

/**
 * The version a commit count reads as: <full>.<middle>.<commits since the last
 * of either>. A full release starts both later numbers again, a middle one the last.
 * It is semver as it stands, which the installers need.
 */
export function versionLabel(n = COMMIT_COUNT, releases = RELEASE_COMMITS, middles = MIDDLE_COMMITS) {
  const full = releases.filter(r => r <= n);
  const start = full.at(-1) ?? 0;
  const middle = middles.filter(r => r > start && r <= n);
  return `${full.length}.${middle.length}.${n - (middle.at(-1) ?? start)}`;
}

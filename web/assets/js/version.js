// Stamped by save.bat on every commit - do not edit these two lines by hand.
export const COMMIT_COUNT = 967;
export const VERSION = '1.0.967';

// Commits crowned as major releases, ascending. `save.bat crown "message"`
// appends the commit it makes; save.bat reads the list from here, so there is
// no second copy of it. Keep it on one line - the crown finds it by regex.
export const RELEASE_COMMITS = [966];

/**
 * The version a commit count reads as: <big releases so far>.0.<count>. The
 * count never starts again, so 0.0.965 is followed by 1.0.966. It is semver as
 * it stands, which the installers need.
 */
export function versionLabel(n = COMMIT_COUNT, releases = RELEASE_COMMITS) {
  return `${releases.filter(r => n >= r).length}.0.${n}`;
}

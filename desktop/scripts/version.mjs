// The release version, from the one stamp. save.bat writes VERSION into
// web/assets/js/version.js as semver (1.0.967), which electron-builder needs.
// Shared by scripts/portable.mjs and the release workflow, so both check it the
// same way. Run directly, it prints `version=` and `label=` lines for
// $GITHUB_OUTPUT.

import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const VERSION_JS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'web', 'assets', 'js', 'version.js');

/** The label itself, when it is three numbers. Anything else is refused, not guessed. */
export function semver(label) {
  if (!/^\d+\.\d+\.\d+$/.test(String(label))) throw new Error(`VERSION "${label}" is not <major>.<minor>.<count>`);
  return label;
}

/** The stamped label and its semver. */
export async function stampedVersion() {
  const { VERSION } = await import(pathToFileURL(VERSION_JS).href);
  return { label: VERSION, version: semver(VERSION) };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { label, version } = await stampedVersion();
  console.log(`version=${version}`);
  console.log(`label=${label}`);
}

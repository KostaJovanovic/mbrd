// Which small Windows update fits this copy, if any. Its name ends in a hash of
// what it leaves out, and the package lists the hashes this copy has, smallest
// update first (scripts/update-parts.mjs). Pure, so the root suite tests it.

/** mbrd-Windows-update-<version>-<hash>.exe. INSTALLER_ASSET passes it by. */
export const SMALL_ASSET = /^mbrd-Windows-update-(\d+(?:\.\d+)*)-([0-9a-f]{12})\.exe$/;

/** The smallest update to `version` that leaves out only what `parts` says is here. */
export function smallUpdate<T extends { name: string }>(assets: T[], version: string, parts: unknown): T | undefined {
  for (const part of Array.isArray(parts) ? parts : []) {
    const found = assets.find(a => {
      const m = SMALL_ASSET.exec(a.name);
      return m?.[1] === version && m[2] === part;
    });
    if (found) return found;
  }
  return undefined;
}

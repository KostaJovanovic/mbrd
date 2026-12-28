// Names for the files outside.ts writes. Main's own check: a page with an XSS
// can send any string. Pure, so the root suite tests it.

/** Windows refuses these names, with or without an extension. */
const DEVICE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** One plain file name: no folder, no hidden dot, nothing Windows refuses. The
 *  extension is kept whatever is cut. */
export function plainFile(said: unknown): string {
  const clean = (typeof said === 'string' ? said : '').split(/[\\/]/).at(-1)!
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/\s+/g, ' ').replace(/^[. ]+/, '').replace(/[. ]+$/, '');
  const dot = clean.lastIndexOf('.');
  const stem = (dot > 0 ? clean.slice(0, dot) : clean).slice(0, 120).trim() || 'file';
  const ext = dot > 0 ? clean.slice(dot, dot + 20) : '';
  return (DEVICE.test(stem.split('.')[0]) ? '_' : '') + stem + ext;
}

export const extOf = (name: string): string =>
  (name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '');

/** The same names, with a number on each that came before. */
export function distinct(names: readonly string[]): string[] {
  const taken = new Set<string>();
  return names.map(name => {
    const dot = name.lastIndexOf('.');
    const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
    let free = name;
    for (let n = 2; taken.has(free.toLowerCase()); n++) free = `${stem} (${n})${ext}`;
    taken.add(free.toLowerCase());
    return free;
  });
}

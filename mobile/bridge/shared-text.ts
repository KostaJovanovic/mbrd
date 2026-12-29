// Text shared to the app, as the file that import/drop.ts makes a card of. A
// link, alone or after one short title, becomes a Windows internet shortcut,
// which is a link card. Any other text stays text, whole.

/** The longest title in front of a link; past it the words are a message. */
const TITLE_MAX = 120;

export function sharedText(text: string): { name: string, body: string } {
  const link = /^(?:([^\r\n]+?)\s+)?(https?:\/\/\S+)$/i.exec(text.trim());
  const title = link?.[1] ?? '';
  if (!link || title.length > TITLE_MAX || /https?:\/\//i.test(title)) return { name: 'Shared text.txt', body: text };
  // The name of the file is the card's: a slash in it would be a folder.
  return { name: `${title.replace(/[\\/]/g, ' ') || 'Shared link'}.url`, body: `[InternetShortcut]\r\nURL=${link[2]}\r\n` };
}

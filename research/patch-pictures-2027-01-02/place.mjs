// Which picture goes under which bullet of patch-notes.md, and what it shows.
//   node place.mjs          checks that every picture and every bullet is there, and writes review.html
//   node place.mjs --apply  makes web/assets/img/patch-<name>.avif of them, 576 by 360, and puts them in

import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sharp } from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url)), ROOT = join(HERE, '..', '..'), NOTES = join(ROOT, 'patch-notes.md');

/** Group, then [the bullet's first words, the file in out/, what it shows]. */
export const PICTURES = {
  'Call your friends.': [
    ['**Several people on one board at once', 'v1.1-together', 'A board of flowers with the cursor and the selection of somebody called Ana'],
    ['**Nobody comes in without you.', 'v1.1-allow', 'The card at the top right with somebody waiting to join, Deny and Allow'],
    ['**Type in one note or document together', 'v1.1-typing', 'A note with the places of Ana and Marko marked in it'],
  ],
  'And then, there was something.': [
    ['**A calmer look.**', 'v1.0-look', 'A grey board of photos, notes, a sound, a palette and a 3D lamp'],
    ['**Wallpapers made of real photographs:**', 'v1.0-wallpaper', 'A pale green board of flower photos with large crystals at both sides'],
    ['**Turn your words into a collage**', 'v1.0-collage', 'The word flowers, each letter filled with small flowers'],
  ],
  'Short Menu': [
    ['**Copy, Paste, Open and Tags are a row', '798-short', 'The short menu on a photo, with a row of icons at its top'],
    ['**`More options` turns to the full menu', '798-more', 'The full menu on the same photo'],
  ],
  'Up to Date': [["**The phone's panel stays see-through", '792-slider', 'The Whimsy slider on a phone, with the board in sight behind it while it is dragged']],
  'Belt and Braces': [
    ['**A broken 3D model or cover picture', '790-broken', 'A 3D shell beside a card that says the file is not a glTF file'],
    ["**Each spreadsheet sheet shows under its own tab's name", '790-sheet', 'A spreadsheet open in the viewer, with the sheets Cabin and Food'],
  ],
  'Hand Picked': [['**Every palette starts on its own piece', '780-palettes', 'The same board in Papyrus with flowers, Absinthe with monstera leaves and Orca with sea holly']],
  'Steady Dashes': [["**A hint card's dashed edge", '778-hints', 'A new board with its three dashed hint cards and the whimsy dial']],
  'Clear Edges': [['**A window shaped like a phone', '777-phone', 'Three boards at Softish in phone-shaped windows, with no wallpaper']],
  Greenhouse: [
    ['**Softish has wallpaper graphics:', '775-wallpaper', 'A sea board at Softish with a wallpaper piece at both edges'],
    ['**A board saved by a newer mbrd asks', '775-newer', 'The question for a board made in a newer mbrd, with Open anyway'],
  ],
  'High Refresh': [['**`Open benchmark board` in Settings', '740-bench', 'The benchmark board, full of coloured cards']],
  'Canvas First': [["**Phones open on the canvas", '731-canvas', 'The canvas on three phones, at Softish, the middle and Harsh']],
  'Right Names': [['**The `System` tab is now `Settings`', '725-settings', 'The sidebar with its Settings tab open']],
  'Flat Top': [['**`Select multiple` clears the screen', '704-select', 'Four cards picked, with only the Done selecting button over the board']],
  'Boards Within': [
    ['**`New board inside` makes a board', '689-card', 'A board of sea photos with a smaller board as a card on it'],
    ['**A trail shows the boards above', '689-inside', 'Inside that board, with the trail back at the top left'],
    ['**Find takes colour words,', '689-colour', 'Find with the word orange typed, and the jetty and the jellyfish under it'],
  ],
  'Open Book': [
    ['**`S` opens a search over every command**', '645-search', 'The command search open over a board'],
    ['**A LaTeX editor:**', '645-latex', 'A LaTeX file about tides beside its typeset page'],
    ['**An example board explains the app', '645-example', 'The example board, with notes that say how the app works'],
  ],
  'Second Try': [['**A picture the browser could not draw', '599-retry', 'A card for IMG_0412.heic with a Retry button']],
  'Elbow Room': [['**Every board in the list has a picture,**', '596-boards', 'The board list with three boards, each with its picture']],
  'Small Mercies': [
    ['**`?` opens the keyboard shortcuts.**', '585-keys', 'The list of keyboard shortcuts in the sidebar'],
    ['**A `Select` fold on the card menu**', '585-select', 'The menu of a photo with Select open'],
  ],
  'In Motion': [['**A picture opened from a card flies', '551-flight', 'A photo of cliffs on its way from its card to the viewer']],
  'No Dead Weight': [
    ["**On a phone, the text editor's tools", '539-editor', 'The text editor on a phone, with its tools in two rows at the top'],
    ['**Archive and folder cards are drawn as folders.**', '539-archive', 'An archive card shaped like a folder, with an Unzip button'],
  ],
  'The Blank Page': [
    ['**`Edit` opens a `.md`', '486-editor', 'A packing list open in the text editor'],
    ['**_Vomit Mode_ keeps you writing', '486-vomit', 'The times to choose from in Vomit Mode'],
    ['**A `.fountain` screenplay opens', '486-screenplay', 'A screenplay called The Lighthouse on its page'],
  ],
  'Print Ready': [
    ['**`Save image` and `Save PDF` ask first.**', '464-export', 'The Save image window, with the detail, the margin and a preview'],
    ['**A sticky styles its words, not its lines.**', '464-note', 'One word of a sticky picked, and the colours to highlight it with'],
  ],
  'From the Camera': [['**`What this board weighs` says', '438-weight', 'The list of the heaviest files on a board']],
  'Steady Hands': [['**The title card, once thrown away,', '414-special', "The title card on the Drawer's Special shelf"]],
  'The Other Button': [
    ['**Right-click a step on the Timeline**', '412-step', 'The menu of a step on the Timeline'],
    ['**Right-click the player**', '412-player', 'The menu of the player, over its bar'],
  ],
  'Files and Light': [['**The Android app keeps each board as a file', '405-phone', 'Three phones: a board as the Feed, the same board as the canvas, and the board list']],
  'Past the Edge': [['**A right-click inside a fence', '403-fence-menu', 'The menu of a fence called Shore']],
  Unpacked: [
    ['**A ZIP, TAR, 7z, RAR or `.gz` arrives', '402-archive', 'A card for Last summer.zip with an Unzip button'],
    ['**The Timeline is a bar along the foot', '402-timeline', 'The Timeline along the foot of the window, with a mark for each step'],
    ['**A fence can wear one of the four note colours,**', '402-fences', 'Two fences on a board, one blue and one grey-green'],
  ],
  'Pocket Size': [['**mbrd is an Android app now,**', '317-phone', 'Three phones: a board as the Feed, the same board as the canvas, and the sidebar']],
  'Well Connected': [['**Connection lines go around the cards', '303-lines', 'Lines between cards that bend around the photos in their way']],
  'Live Links': [['**Every link card wears its site,**', '296-links', 'Six link cards, each with the name and the logo of its site']],
  'Own Title Bar': [['**The desktop window draws its own title bar,**', '294-titlebar', 'The Windows app, with the name of the board in its own title bar']],
  'A Window of Its Own': [['**mbrd installs on Windows, macOS and Linux**', '291-download', 'The download page, with a button each for Windows, macOS and Linux']],
  'Off This Machine': [['**`Keep this board` copies a board', '272-drive', 'The sidebar with the Connect Google Drive button']],
  'Even Edges': [["**The tour's chips and the timeline's marks", '270-tour', 'A board with five numbered stops and the bar of the tour under it']],
  'Under the Hand': [['**Hover a card to follow its threads.**', '263-threads', 'A note and the two photos joined to it, with the rest of the board faded']],
  'The Long Way Round': [['**Word, PowerPoint and the older', '257-documents', 'A Word file, a PowerPoint file and a PDF, each with its picture']],
  'Face Up': [['**Programs, app packages, ebooks and comics**', '252-covers', 'A Word file, an ebook and a comic, each showing its cover']],
  'Every Corner': [['**Pick several cards with a finger.**', '234-select', 'Three cards picked on a phone']],
  'Every Step': [
    ['**The Timeline, under System,', '205-timeline', 'The Timeline under a board, with a mark for each step'],
    ["**A style tile shows the board's palette,", '205-tile', 'A style tile with three photos, a row of colours and the name of the typeface'],
  ],
  'On the Record': [['**The changelog is a page of the app,**', '195-page', 'The first patch notes page']],
  'The Viewer': [
    ['**Documents open properly:**', '176-word', 'A Word file open in the viewer'],
    ['**A PDF opens page by page,**', '176-pdf', 'A PDF open in the viewer, on a page with a photo of a lake'],
  ],
  'Threads and Shapes': [
    ['**Draw a connection between two cards,**', '132-join', 'A line between a note and a photo, with its small chip'],
    ['**Stickers:** shapes to drag', '132-stickers', 'The sticker drawer open beside a board'],
  ],
  'Feed and Playlist': [
    ['**The Feed** shows a board', '128-feed', 'A board as one scrolling column'],
    ['**The Playlist** plays every', '128-playlist', 'The Playlist window with one song'],
  ],
  Regions: [
    ['**mbrd is on the web at an address,**', '122-fences', 'Two fences on a board, called Shore and Colours'],
    ['**Fences** are named regions', '122-cork', 'A fence at Softish, with photos on it like prints'],
  ],
  'Grain and Credit': [
    ['**A now-playing bar**', '112-playing', 'A song playing, with its bar at the foot of the board'],
    ['**A credits sheet**', '112-credits', 'The credits, with valjdakosta and Omar Žunić'],
  ],
  'Solid Ground': [['**Saving and reopening a board full of photographs', '105-photos', 'A board of twenty-three photographs']],
  'By the Beat': [['**A redrawn app icon:**', '90-icon', 'The app icon: three cards on a grid']],
  'Light Load': [['**The Mobile foot collapses', '75-foot', 'The buttons at the foot of a phone, in one row']],
  Hardening: [['**Sticky notes were rebuilt,**', '60-notes', 'Three sticky notes in three colours']],
  'Pigment and Paper': [['**The palette is read off your own pictures:**', '51-palette', 'Three boards that took red, green and blue from their photos']],
  'Taking Shape': [
    ['**3D models on the board.**', '47-models', 'A board with three 3D models between the photos'],
    ['**Find on the board with `Ctrl+K`.**', '47-find', 'Find open over a board, with four matches'],
  ],
  'First Light': [
    ['**mbrd arrived:**', '1-first', 'The very first commit: photos, two notes and a song on a dotted board'],
    ['**A web of threads between items.**', '18-board', 'Photos, notes and a song joined by threads, at the end of the first day'],
    ['**The whimsy axis,**', '18-whimsy', 'The same board at Softish, the middle and Harsh'],
  ],
};

/** The notes with the pictures in, and what is wrong with them. */
function placed(text) {
  const lines = text.split('\n'), wrong = [], out = name => `patch-${name.replace(/^v1\.\d-/, '')}`;
  for (const [group, list] of Object.entries(PICTURES)) {
    const at = lines.indexOf(`## ${group}`);
    if (at < 0) { wrong.push(`no group ${group}`); continue; }
    let end = lines.findIndex((l, i) => i > at && l.startsWith('## '));
    if (end < 0) end = lines.length;
    for (const [words, file, said] of list) {
      if (!existsSync(join(HERE, 'out', `${file}.webp`))) wrong.push(`no picture ${file}`);
      const i = lines.findIndex((l, k) => k > at && k < end && l.replace(/^- (\[\w+\] )?/, '').startsWith(words));
      if (i < 0) { wrong.push(`no bullet in ${group}: ${words}`); continue; }
      let last = i;
      while (/^\s+\S/.test(lines[last + 1] ?? '') && !/^\s+!\[/.test(lines[last + 1])) last++;
      const had = /^\s+!\[/.test(lines[last + 1] ?? '');
      lines.splice(last + 1, had ? 1 : 0, `  ![${said}](${out(file)}.avif)`);
      if (!had) end++;
    }
  }
  return { text: lines.join('\n'), wrong, out };
}

/** Every group with no picture, so that none is left out by accident. */
const without = t => t.slice(t.indexOf('\n## Releases')).split('\n## ').slice(2).filter(g => !/^\s+!\[/m.test(g)).map(g => g.split('\n')[0]);
const notes = readFileSync(NOTES, 'utf8').replaceAll('\r\n', '\n'), crlf = readFileSync(NOTES, 'utf8').includes('\r\n');
const { text, wrong, out } = placed(notes);
console.log(wrong.length ? wrong.join('\n') : 'every picture and every bullet is there');
console.log('no picture:', without(text).join(', '));
console.log(`${Object.values(PICTURES).flat().length} pictures in ${Object.keys(PICTURES).length} groups`);
writeFileSync(join(HERE, 'review.html'), `<!doctype html><meta charset="utf-8"><title>Patch note pictures</title><style>body{font:15px/1.5 system-ui;margin:32px;background:#f3f3f2;color:#222}h2{font-size:18px;margin:32px 0 8px}.row{display:flex;gap:16px;flex-wrap:wrap}figure{margin:0;width:440px}img{width:440px;height:275px;border-radius:8px;display:block}figcaption{font-size:13px;color:#555;margin-top:6px}</style><h1>Patch note pictures</h1>${Object.entries(PICTURES).map(([g, l]) => `<h2>${g}</h2><div class="row">${l.map(([, f, said]) => `<figure><img loading="lazy" src="out/${f}.webp" alt=""><figcaption>${said}</figcaption></figure>`).join('')}</div>`).join('')}`);
if (process.argv.includes('--apply')) {
  if (wrong.length) throw new Error('not applied');
  for (const [, file] of Object.values(PICTURES).flat()) {
    const to = join(ROOT, 'web', 'assets', 'img', out(file));
    await sharp(join(HERE, 'out', `${file}.webp`)).resize(576, 360).avif({ quality: 50, effort: 4 }).toFile(`${to}.avif`);
    rmSync(`${to}.webp`, { force: true }); // the larger copy this one replaces; out/ keeps it
  }
  writeFileSync(NOTES, crlf ? text.replaceAll('\n', '\r\n') : text);
}

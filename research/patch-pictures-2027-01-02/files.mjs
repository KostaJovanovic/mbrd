// Documents for the pictures, made here: a leaflet as PDF, a letter as Word, a sheet, a book,
// a comic, a LaTeX file, a screenplay. Written to the temp folder each run.

import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { writeZip } from '../../web/assets/js/storage/zip.ts';
import { SRC, sharp } from './lib.mjs';

const TMP = 'J:/cache/temp/patch-files';
mkdirSync(TMP, { recursive: true });
const photo = (name, w = 900) => sharp(join(SRC, 'photos', `${name}.jpg`)).resize({ width: w }).jpeg({ quality: 84 }).toBuffer();
const zip = async (name, entries) => {
  const z = await writeZip(entries.map(([n, d]) => ({ name: n, data: Buffer.isBuffer(d) ? d : Buffer.from(d), compress: false })));
  const path = join(TMP, name);
  writeFileSync(path, Buffer.from(await z.arrayBuffer()));
  return path;
};
const text = (name, body) => { const path = join(TMP, name); writeFileSync(path, body); return path; };
const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

/** A Word letter with headings, a list and a photo. `cover` puts a thumbnail in it. */
export async function docx(name = 'The way up.docx', { cover = '' } = {}) {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const p = (t, style = '', r = '') => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r>${r}<w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
  return { name, type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', path: await zip(name, [
    ['[Content_Types].xml', `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`],
    ['_rels/.rels', `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>${cover ? '<Relationship Id="r2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail" Target="docProps/thumbnail.jpeg"/>' : ''}</Relationships>`],
    ...(cover ? [['docProps/thumbnail.jpeg', await photo(cover, 500)]] : []),
    ['word/_rels/document.xml.rels', `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="s1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['word/styles.xml', `${X}<w:styles ${W}><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:rPr><w:b/><w:sz w:val="40"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style></w:styles>`],
    ['word/document.xml', `${X}<w:document ${W}><w:body>${p('The way up', 'Heading1')}${p('Leave by nine. The road is dry until the red barn, and after that it is whatever the week left behind. There is bread and cheese in the village, and the shop shuts at noon.')}
      ${p('What to bring', 'Heading2')}${p('Wool socks, the good knife, and film for the camera. Coffee, and more of it than last time.')}${p('At the cabin', 'Heading2')}${p('The key is under the third stone from the door. Light the stove first and open the shutters after, or the smoke will not know where to go.')}${p('The boat is tied on the left side of the jetty. Bail it out before you sit in it.')}<w:sectPr/></w:body></w:document>`],
  ]) };
}

export async function epub(name = 'Salt and Stone.epub', cover = 'sea-870') {
  return { name, type: 'application/epub+zip', path: await zip(name, [
    ['mimetype', 'application/epub+zip'],
    ['META-INF/container.xml', `${X}<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`],
    ['content.opf', `${X}<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="i"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="i">1</dc:identifier><dc:title>Salt and Stone</dc:title><meta name="cover" content="cover"/></metadata><manifest><item id="cover" href="cover.jpg" media-type="image/jpeg" properties="cover-image"/><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c"/></spine></package>`],
    ['cover.jpg', await photo(cover, 700)], ['c.xhtml', '<html xmlns="http://www.w3.org/1999/xhtml"><body><p>Salt</p></body></html>'],
  ]) };
}
export const cbz = async (name = 'Tide 1.cbz', pages = ['sea-1069', 'sea-846', 'sea-49']) => ({ name, type: 'application/vnd.comicbook+zip', path: await zip(name, await Promise.all(pages.map(async (p, i) => [`${i + 1}.jpg`, await photo(p, 700)]))) });
export const photosZip = async (name = 'Last summer.zip', pages = ['sea-1050', 'sea-870', 'sea-49', 'travel-77', 'sea-846', 'dusk-867']) => ({ name, type: 'application/zip', path: await zip(name, await Promise.all(pages.map(async p => [`${p}.jpg`, await photo(p, 1000)]))) });

export const csv = (name = 'Costs.csv') => ({ name, type: 'text/csv', path: text(name, 'Item,Nights,Each,Total\nCabin,3,64,192\nFerry,2,18,36\nFirewood,3,9,27\nFilm,4,12,48\nBread and cheese,3,11,33\nCoffee,1,14,14\nBoat hire,1,45,45\nSum,,,395\n') });

/** A sheet of several tabs. */
export async function xlsx(name = 'Costs.xlsx', tabs = { Cabin: [['Item', 'Nights', 'Each', 'Total'], ['Cabin', 3, 64, 192], ['Ferry', 2, 18, 36], ['Firewood', 3, 9, 27], ['Film', 4, 12, 48], ['Bread and cheese', 3, 11, 33], ['Coffee', 1, 14, 14], ['Boat hire', 1, 45, 45]], Food: [['Item', 'Who'], ['Bread', 'Mira']], Tools: [['Tool'], ['Axe']] }) {
  const names = Object.keys(tabs), R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  return { name, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', path: await zip(name, [
    ['[Content_Types].xml', `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${X}<workbook xmlns="${M}" xmlns:r="${R}"><sheets>${names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="r${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="r${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`],
    ...names.map((n, i) => [`xl/worksheets/sheet${i + 1}.xml`, `${X}<worksheet xmlns="${M}"><sheetData>${tabs[n].map((row, r) => `<row r="${r + 1}">${row.map((v, c) => { const at = `${'ABCDEFG'[c]}${r + 1}`; return typeof v === 'number' ? `<c r="${at}"><v>${v}</v></c>` : `<c r="${at}" t="inlineStr"><is><t>${v}</t></is></c>`; }).join('')}</row>`).join('')}</sheetData></worksheet>`]),
  ]) };
}

/** A leaflet of two pages, printed by the browser that is already open. */
export async function pdf(ctx, name = 'Route.pdf') {
  const path = join(TMP, name);
  if (!existsSync(path)) {
    const page = await ctx.newPage();
    const pic = async (p, w) => `data:image/jpeg;base64,${(await photo(p, w)).toString('base64')}`;
    await page.setContent(`<style>@page { size: 420px 594px; margin: 0 } body { margin: 0; color: #20242a; font: 16px/1.7 Georgia } section { width: 420px; height: 594px; box-sizing: border-box; padding: 38px; break-after: page; background: #fbfaf6 }
      h1 { font: 700 44px/1 Georgia; margin: 0 0 20px } img { width: 344px; height: 215px; object-fit: cover; display: block; margin: 0 0 20px }</style>
      <section><h1>The way up</h1><img src="${await pic('green-434', 800)}"><div>Leave by nine</div><div>Bread and cheese in the village</div><div>Left at the red barn</div><div>Key under the third stone</div></section>
      <section><h1>The way down</h1><img src="${await pic('snow-906', 800)}"><div>Shut the shutters</div><div>Ash in the tin, not the bin</div><div>Stone back where it was</div></section>`);
    await page.pdf({ path, width: '420px', height: '594px', printBackground: true });
    await page.close();
  }
  return { name, type: 'application/pdf', path };
}

export const md = (name = 'Packing.md') => ({ name, type: 'text/markdown', path: text(name, '## To bring\n\n- [x] wool socks\n- [x] the good knife\n- [ ] film for the camera\n- [ ] coffee, *lots*\n\n> Ask Mira about the blanket.\n\nThe boat is tied on the **left** side of the jetty. Bail it out before you sit in it.\n') });
export const tex = (name = 'Tides.tex') => ({ name, type: 'application/x-tex', path: text(name, '\\documentclass{article}\n\\title{On Tides}\n\\author{Mira}\n\\begin{document}\n\\maketitle\n\n\\section{The pull}\nThe moon pulls the near side of the sea harder than the far side.\nThe difference falls with the cube of the distance:\n\\[\n  a_t = \\frac{2 G M r}{d^3}\n\\]\n\n\\section{The height}\nOver one day the water follows two waves:\n\\[\n  h(t) = \\sum_{k=1}^{2} A_k \\cos(\\omega_k t + \\varphi_k)\n\\]\nThe larger one, $A_1$, is the moon\'s.\n\n\\begin{itemize}\n  \\item High water comes twice a day.\n  \\item It comes $50$ minutes later each day.\n\\end{itemize}\n\\end{document}\n') });
export const fountain = (name = 'The Lighthouse.fountain') => ({ name, type: 'text/plain', path: text(name, 'Title: The Lighthouse\nAuthor: Mira\n\nEXT. CLIFFS - DUSK\n\nThe lamp turns. Somebody has left the door open.\n\nMIRA\n(from the stairs)\nYou said it was automatic.\n\nTHE KEEPER\nIt is. I only keep it company.\n\nINT. LAMP ROOM - NIGHT\n\nGlass on every side. Far below, one boat and its one light.\n\nMIRA\nDoes it ever answer?\n\nThe beam crosses the boat. The boat blinks, twice.\n') });
export const image = (name, photoName) => ({ name, type: 'image/jpeg', path: join(SRC, 'photos', `${photoName}.jpg`) });

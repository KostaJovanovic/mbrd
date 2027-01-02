// The pictures, by the last commit of their group in patch-notes.md. Run some or all:
//   node research/patch-pictures-2027-01-02/scenes.mjs 18 47 ...
// Each group's pictures land in out/ as <commit>-<what>.webp, 880 by 550.

import { copyFileSync } from 'node:fs';
import { C, F, FENCE, L, MODEL, N, P, S, SRC, STL, T, TUNE, VIDEO, closeAll, open, pack, rows, sharp, strips } from './lib.mjs';
import { cbz, csv, docx, epub, fountain, image, md, pdf, photosZip, tex, xlsx } from './files.mjs';

const PAINT = N('# Paint\nthe blue of the door, not of the water', 0, 0, 1, 210, 200);
const SHORE = N('# Bring back\nflat stones and one good shell', 0, 0, 3, 210, 200);
const WIKI = L('https://en.wikipedia.org/wiki/Lighthouse', 'Lighthouse', 0, 0);
/** The sea board: photos, notes, a link and a sound, with room for a title. */
const SEA = (more = []) => rows([
  [P('sea-1050'), P('sea-870'), ...(more.title ? [T(0, 0, 360, 130)] : []), P('sea-1069'), P('travel-77')],
  [TUNE(0, 0), PAINT, P('sea-49'), P('sea-846'), ...(more.mid ?? [])],
  [P('dusk-867'), SHORE, P('sea-909'), ...(more.low ?? [WIKI]), P('sea-626')],
]);
/** No title card and no axes, for a picture of a few cards dropped on a new board. */
const bare = s => s.hide('#toast, .toast, #scale-bar, .axis, #origin-mark, [data-id="__title__"]');
/** Steps for the Timeline: arrangements and two more photos. */
const steps = async s => {
  for (const [i, c] of ['spiral', 'rows', 'grid', 'scatter'].entries()) {
    await s.cmd('arrangeAs', c).catch(() => {}); await s.rest(500);
    await s.drop([image(['tulips.jpg', 'frog.jpg', 'pug.jpg', 'bench.jpg'][i], ['flowers-696', 'green-935', 'animals-1062', 'warm-553'][i])], 1100, 250 + i * 60); await s.rest(700);
  }
  await s.cmd('arrangeAs', 'grid').catch(() => {}); await s.rest(700);
  await s.page.mouse.click(30, 400); await s.cmd('fit'); await s.rest(900);
};
const quiet = s => s.hide('#toast, .toast, #scale-bar');

const scenes = {
  async 18() {
    const s = await open(18);
    await s.board({ items: SEA() }); await quiet(s);
    await s.shot('18-board');
    await s.close();
    await levels(18, '18-whimsy', { items: SEA() }, { x: -40, y: -20, zoom: 1.1 });
  },
  async 47() {
    const s = await open(47);
    await s.board({ items: rows([[P('sea-1050'), STL('Jug', 0, 0), P('travel-77')], [STL('Lamp', 0, 0), P('sea-49'), STL('Shell', 0, 0), TUNE(0, 0)]]) }); await quiet(s);
    await s.shot('47-models');
    await s.cmd('find'); await s.rest(500);
    await s.page.keyboard.type('j'); await s.rest(600);
    await s.shot('47-find', { w: 760, y: 260 });
    await s.close();
  },
  async 51() {
    const strip = [];
    for (const [i, set] of [['flowers-696', 'flowers-360', 'warm-553', 'flowers-976'], ['green-189', 'green-940', 'green-306', 'green-935'], ['sea-1050', 'sea-846', 'sea-870', 'sea-49']].entries()) {
      const s = await open(51, { w: 560, h: 1040, scale: 1.5 });
      await s.board({ items: rows(set.map(p => [P(p)]), { high: 230 }) }); await quiet(s);
      await s.rest(1200);
      strip.push(await s.peek(`palette${i}`));
      await s.close();
    }
    await strips('51-palette', strip);
  },
  async 60() {
    const s = await open(60);
    await s.board({ items: [
      N('# Packing\n- wool socks\n- the good knife\n- film for the camera', -250, 20, 1, 220, 220), N('# Late October\nThe coat has been through two winters since. So has one acorn, and a leaf.', 0, 20, 2, 220, 220),
      N('# Bring back\nflat stones and one good shell', 250, 20, 3, 220, 220)] }, { x: 0, y: 0, zoom: 1.4 }); await quiet(s);
    await s.shot('60-notes', { w: 1100 });
    await s.close();
  },
  async 75() {
    const s = await open(75, { phone: true });
    await s.board({ items: rows([[P('sea-1050')], [P('sea-846')], [P('sea-49')]]) }); await quiet(s);
    await s.shot('75-foot', { y: 844 });
    await s.close();
  },
  async 90() {
    const s = await open(90, { scale: 1 });
    await s.page.setContent(`<body style="margin:0;height:800px;display:grid;place-items:center;background:#f4efe4"><img src="${s.page.url()}assets/img/icon.svg" style="width:420px;height:420px">`);
    await s.rest(500);
    await s.shot('90-icon', { w: 800 });
    await s.close();
  },
  async 105() {
    const s = await open(105);
    await s.board({ items: rows([
      [P('sea-1050'), P('sea-870'), P('sea-1069'), P('travel-77'), P('sea-13'), P('green-189')], [P('sea-49'), P('travel-947'), T(0, 0, 330, 130), P('sea-846'), P('dusk-867'), P('sea-640')],
      [P('sea-909'), P('sea-609'), P('sea-626'), P('green-306'), P('flowers-152'), P('warm-553')], [P('snow-906'), P('green-434'), P('home-431'), P('animals-1062'), P('green-977'), P('night-901')]], { gap: 24 }), title: 'Everywhere' }); await quiet(s);
    await s.shot('105-photos');
    await s.close();
  },
  async 112() {
    const s = await open(112);
    await s.board({ items: SEA({ title: 1 }), joins: [['Paint', 'swell.jpg'], ['Lighthouse', 'white town.jpg']] }); await quiet(s);
    await s.page.locator('.play').first().click(); await s.rest(2500);
    await s.shot('112-playing', { y: 800, w: 900 });
    await s.cmd('credits'); await s.rest(700); await s.shot('112-credits', { w: 620 });
    await s.close();
  },
  async 122() {
    const s = await open(122);
    await s.board({ title: 'Harbour', items: [T(-60, 330, 380, 130), FENCE('Shore', -330, 0, 560, 420), FENCE('Colours', 250, 0, 440, 420),
      P('sea-1050', -460, 80, 240), P('sea-49', -190, 80, 220), SHOREAT(-460, -110), P('sea-909', -200, -105, 250), C('#2f4858', 130, 70), C('#e9c46a', 290, 70), C('#c2553a', 130, -110), C('#4f6d4a', 290, -110)] }, { x: -40, y: 60, zoom: 1.05 }); await quiet(s);
    await s.shot('122-fences');
    await s.close();
    const soft = await open(122, { whimsy: 0 });
    await soft.board({ title: 'Harbour', items: [T(-330, 300, 380, 110), FENCE('Shore', -330, 0, 560, 420), P('sea-1050', -460, 80, 240), P('sea-49', -190, 80, 220), SHOREAT(-460, -110), P('sea-909', -200, -105, 250)] }, { x: -330, y: 20, zoom: 1.5 }); await quiet(soft);
    await soft.shot('122-cork');
    await soft.close();
  },
  async 128() {
    const s = await open(128);
    await s.board({ items: SEA({ title: 1 }) }); await quiet(s);
    await s.cmd('feed'); await s.rest(1500);
    await s.shot('128-feed');
    await s.cmd('feed'); await s.rest(600); await s.cmd('playlist'); await s.rest(800);
    await s.shot('128-playlist', { x: 1100, y: 660, w: 620 });
    await s.close();
  },
  async 132() {
    const s = await open(132);
    await s.board({ items: [...SEA({ title: 1 }), S('star', -455, 330, -9, 84), S('heart', 120, -300, 8, 84)], joins: [['Porch tune.wav', 'cliffs.jpg'], ['Paint', 'white town.jpg'], ['Bring back', 'swell.jpg']] }); await quiet(s);
    await s.cmd('stickers'); await s.rest(700);
    await s.shot('132-stickers', { x: 1000, y: 480, w: 820 });
    await s.cmd('stickers'); await s.rest(400);
    const a = await s.card('Paint'), b = await s.card('white town');
    await s.page.mouse.click((a.left + a.w + b.left) / 2, (a.y + b.y) / 2); await s.rest(700); await s.peek('chip');
    await s.shot('132-join', { x: (a.x + b.x) / 2, y: a.y, w: 560 });
    await s.close();
  },
  async 176() {
    const s = await open(176);
    await s.board({ items: SEA({ title: 1 }) }); await quiet(s);
    for (const [f, name, at] of [[await docx(), 'word', { x: 400, y: 250, w: 760 }], [await pdf(s.ctx), 'pdf', {}]]) {
      await s.drop([f], 400, 500); await s.rest(1500);
      const id = await s.eval(n => window.mbrd.board.items.find(i => i.name.includes(n))?.id, f.name.split('.')[0]);
      await s.cmd('openViewer', id); await s.rest(1500); await s.shot(`176-${name}`, at);
      await s.page.keyboard.press('Escape'); await s.rest(500);
    }
    await s.close();
  },
  async 195() {
    const s = await open(195, { path: '/patch' }); await s.rest(1500); await s.shot('195-page', { x: 540, y: 400, w: 1080 }); await s.close();
  },
  async 205() {
    const s = await open(205, { timeline: true });
    await s.board({ items: rows([[P('sea-1050'), P('sea-846'), T(0, 0, 360, 130)], [P('sea-49'), P('sea-909'), PAINT]]) }); await quiet(s);
    await steps(s);
    await s.cmd('timeline'); await s.rest(900); await s.cmd('fit'); await s.rest(900);
    await s.shot('205-timeline', { y: 800, w: 1000 });
    await s.close();
    const t = await open(205);
    await t.board({ items: rows([[P('sea-1050'), P('sea-870'), P('sea-846')]], { high: 200, y: 900 }) }, { x: 0, y: 0, zoom: 1.6 }); await quiet(t);
    await t.cmd('addStyleTile'); await t.rest(1000); await t.page.mouse.click(30, 400);
    await t.shot('205-tile', { w: 1060 });
    await t.close();
  },
  async 234() {
    const s = await open(234, { phone: true });
    await s.cmd('canvas'); await s.rest(400);
    await s.board({ items: rows([[T(0, 0, 360, 130)], [P('sea-1050'), P('sea-870')], [P('sea-846'), P('sea-49')], [P('travel-77'), P('sea-1069')]], { high: 200 }) }, { x: 0, y: -60, zoom: 0.72 }); await quiet(s);
    await s.cmd('toggleMultiSelect'); await s.rest(400);
    for (const n of ['cliffs', 'lighthouse', 'white town']) { const c = await s.card(n); await s.page.touchscreen.tap(c.x, c.y); await s.rest(500); }
    await s.peek('a'); const c = await s.card('cliffs'); await s.shot('234-select', { y: c.y + 70 }); await s.close();
  },
  async 252() {
    const s = await open(252);
    for (const [i, f] of [await docx('Letter.docx', { cover: 'green-434' }), await epub(), await cbz()].entries()) { await s.drop([f], 340 + i * 300, 520); await s.rest(1300); }
    await bare(s); await s.cmd('toggleSetting', 'axes'); await s.page.mouse.click(60, 700); await s.sharp(); await s.view({ x: 0, y: -50, zoom: 1.35 });
    await s.shot('252-covers'); await s.close();
  },
  async 257() {
    const s = await open(257);
    for (const [i, f] of [await docx('Letter.docx', { cover: 'green-434' }), await docx('Slides.pptx', { cover: 'snow-906' }), await pdf(s.ctx)].entries()) { await s.drop([f], 340 + i * 300, 520); await s.rest(1300); }
    await bare(s); await s.cmd('toggleSetting', 'axes'); await s.page.mouse.click(60, 700); await s.view({ x: 0, y: -50, zoom: 1.35 }); await s.shot('257-documents'); await s.close();
  },
  async 263() {
    const s = await open(263);
    await s.board({ items: SEA({ title: 1 }), joins: [['Paint', 'white town.jpg'], ['Bring back', 'swell.jpg'], ['Paint', 'cliffs.jpg']] }); await quiet(s);
    const c = await s.card('Paint'); await s.page.mouse.move(c.x, c.y); await s.rest(900); await s.shot('263-threads', { x: 480, y: 330, w: 900 }); await s.close();
  },
  async 272() {
    const s = await open(272);
    await s.board({ items: SEA({ title: 1 }) }); await quiet(s);
    await s.page.locator('#menu-btn').click(); await s.rest(900);
    await s.eval(() => { for (const e of document.querySelectorAll('#sidebar, #sidebar *')) e.scrollTop = 9999; }); await s.rest(400);
    await s.shot('272-drive', { x: 0, y: 800, w: 700 }); await s.close();
  },
  async 303() {
    const s = await open(303);
    await s.board({ items: SEA({ title: 1 }), joins: [['cliffs.jpg', 'swell.jpg'], ['Paint', 'jetty.jpg'], ['lighthouse.jpg', 'headland.jpg']] }); await quiet(s);
    await s.shot('303-lines', { x: 640, y: 420, w: 1060 }); await s.close();
  },
  async 296() {
    const s = await open(296);
    await s.board({ items: [T(0, 250), L('https://en.wikipedia.org/wiki/Lighthouse', 'Lighthouse', -330, 60), L('https://www.pinterest.com/search/pins/?q=boats', 'Boats', 0, 60), L('https://github.com/valjdakosta', 'GitHub', 330, 60), L('https://open.spotify.com/playlist/37i9dQZF1DX4E3UdUs7fUx', 'Afternoon Acoustic', -330, -130, 270, 160), L('https://www.youtube.com/watch?v=aqz-KE-bpKQ', 'Big Buck Bunny', 0, -130, 270, 160), L('https://www.reddit.com/r/analog', 'Analog', 330, -130)] }); await quiet(s);
    await s.shot('296-links', { y: 800, w: 1180 }); await s.close();
  },
  async 270() {
    const s = await open(270, { timeline: true });
    await s.board({ items: SEA({ title: 1 }) }); await quiet(s);
    await s.cmd('tourEdit'); await s.rest(900);
    for (const n of ['cliffs', 'lighthouse', 'jellyfish', 'Paint', 'green wave']) { const c = await s.card(n); await s.page.mouse.click(c.x, c.y); await s.rest(350); await s.page.locator('.tour-acts button, .tour-foot-row button').first().click(); await s.rest(500); }
    await s.page.mouse.click(30, 300); await s.rest(400);
    await s.peek('tour'); await s.shot('270-tour', { y: 800, w: 1060 }); await s.close();
  },
  async 402() {
    const s = await open(402, { timeline: true });
    await s.board({ title: 'Harbour', items: [T(-60, 330, 380, 130), FENCE('Shore', -330, 0, 560, 420, { tint: 1 }), FENCE('Colours', 250, 0, 440, 420, { tint: 2 }), P('sea-1050', -460, 80, 240), P('sea-49', -190, 80, 200), SHOREAT(-460, -110), P('sea-909', -200, -115, 240), C('#2f4858', 130, 70), C('#e9c46a', 290, 70), C('#c2553a', 130, -110), C('#4f6d4a', 290, -110)] }); await quiet(s);
    await s.shot('402-fences', { y: 460, w: 1120 });
    await s.close();
    const z = await open(402);
    await z.board({ items: rows([[P('sea-1050'), P('sea-870')], [P('travel-77'), P('sea-49')]], { x: -380 }) }, { x: -60, y: 0, zoom: 1.5 }); await bare(z);
    await z.drop([await photosZip()], 850, 400); await z.rest(1500); await z.page.mouse.click(1240, 500); await z.peek('zip');
    await z.shot('402-archive', { x: 760, y: 400, w: 860 }); await z.close();
    const t = await open(402, { timeline: true });
    await t.board({ items: SEA({ title: 1 }) }); await quiet(t); await steps(t); await t.peek('timeline');
    await t.shot('402-timeline', { x: 0, y: 800, w: 1000 }); await t.close();
  },
  async 403() {
    const s = await open(403);
    await s.board({ title: 'Harbour', items: [T(-60, 380, 380, 130), FENCE('Shore', -250, 0, 720, 420, { tint: 1 }), P('sea-1050', -460, 80, 240), P('sea-49', -190, 80, 200), SHOREAT(-460, -110), P('sea-909', -200, -115, 240)] }, { x: -200, y: 0, zoom: 1.2 }); await quiet(s);
    const f = await s.card('Shore'); await s.rightClick(f.left + f.w - 150, f.top + 130); await s.peek('menu'); await s.shot('403-fence-menu', { x: 700, y: 450, w: 1000 }); await s.close();
  },
  async 405() {
    const s = await open(405, { phone: true });
    await s.board({ items: SEA({ title: 1 }) }); await quiet(s); const a = await s.tall('feed');
    await s.cmd('canvas'); await s.rest(900); await s.view({ x: -40, y: 0, zoom: 0.8 }); const c = await s.tall('canvas');
    await s.cmd('library'); await s.rest(900); const b = await s.tall('boards'); await s.close();
    await strips('405-phone', [a, c, b], 'top');
  },
  async 412() {
    const s = await open(412, { timeline: true });
    await s.board({ items: SEA({ title: 1 }) }); await quiet(s); await steps(s);
    const d = await s.page.locator('.tl-step').nth(3).boundingBox(); await s.rightClick(d.x + d.width / 2, d.y + d.height / 2); await s.peek('step');
    await s.shot('412-step', { x: 200, y: 800, w: 760 }); await s.page.keyboard.press('Escape'); await s.rest(400);
    await s.page.locator('.play').first().click(); await s.rest(1500);
    const p = await s.box('#nowplaying'); await s.rightClick(p.x + 40, p.y + p.height / 2); await s.peek('player'); await s.shot('412-player', { x: p.x + p.width / 2, y: p.y - 100, w: 760 }); await s.close();
  },
  async 414() {
    const s = await open(414);
    await s.board({ items: SEA({ title: 1 }) }); await quiet(s);
    for (const n of ['By the sea', 'headland', 'jellyfish', 'old pier']) { const c = await s.card(n); if (c) { await s.page.mouse.click(c.x, c.y); await s.rest(200); await s.page.keyboard.press('Delete'); await s.rest(500); } }
    await s.page.locator('#corner button:visible, [aria-label*=rawer]:visible').first().click(); await s.rest(900);
    await s.press('Special'); await s.rest(600); await s.shot('414-special', { x: 0, y: 800, w: 640 }); await s.close();
  },
  async 464() {
    const s = await open(464);
    await s.board({ items: SEA({ title: 1 }) }); await quiet(s);
    await s.cmd('exportImage'); await s.rest(2500); await s.shot('464-export', { w: 800 }); await s.page.keyboard.press('Escape'); await s.rest(500);
    const id = await s.eval(() => window.mbrd.board.items.find(i => i.name === 'Paint').id); await s.cmd('editNote', id); await s.rest(900);
    await s.page.mouse.dblclick(572, 332); await s.rest(300); await s.page.mouse.click(687, 211); await s.rest(500); await s.peek('note'); await s.shot('464-note', { y: 390, w: 620 });
    await s.close();
  },
  async 486() {
    const s = await open(486);
    for (const [f, name] of [[md(), 'editor'], [fountain(), 'screenplay']]) {
      await s.drop([f], 500, 500); await s.rest(1300);
      const id = await s.eval(() => window.mbrd.board.items.at(-1).id); await s.cmd('editDocument', id); await s.rest(1500); await s.shot(`486-${name}`, { y: 0, w: 1100 });
      if (name === 'editor') { await s.page.locator('button:visible', { hasText: 'Vomit Mode' }).first().click(); await s.rest(600); await s.shot('486-vomit', { x: 900, y: 0, w: 700 }); await s.page.keyboard.press('Escape'); await s.rest(300); }
      await s.page.keyboard.press('Escape'); await s.rest(800);
    }
    await s.close();
  },
  async 539() {
    const s = await open(539, { phone: true });
    await s.drop([md()]); await s.rest(1500);
    await s.cmd('editDocument', await s.eval(() => window.mbrd.board.items.at(-1).id)); await s.rest(1500); await s.shot('539-editor', { y: 0 }); await s.peek('editor'); await s.close();
    const t = await open(539);
    await t.board({ items: rows([[P('sea-1050'), P('sea-870')]], { x: -400 }) }, { x: -60, y: 0, zoom: 1.5 }); await bare(t);
    await t.drop([await photosZip()], 850, 400); await t.rest(1500); await t.page.mouse.click(1240, 500); await t.shot('539-archive', { x: 850, y: 400, w: 860 }); await t.close();
  },
  async 551() {
    const s = await open(551);
    await s.board({ items: SEA({ title: 1 }) }); await quiet(s);
    const c = await s.card('cliffs'); await s.page.mouse.dblclick(c.x, c.y); await s.rest(1200); await s.page.keyboard.press('Escape'); await s.rest(1000);
    // The flight, held half way: every animation the viewer starts with is stopped there.
    await s.eval(() => { const was = Element.prototype.animate; Element.prototype.animate = function (...a) { const it = was.apply(this, a); it.pause(); it.currentTime = it.effect.getComputedTiming().duration * 0.22; return it; }; });
    await s.page.mouse.dblclick(c.x, c.y); await s.rest(900); await s.shot('551-flight'); await s.close();
  },
  async 585() {
    const s = await open(585);
    await s.board({ items: SEA({ title: 1 }) }); await quiet(s);
    const p = await s.card('swell'); await s.rightClick(p.x, p.y - 30); await s.page.locator('[role^=menuitem]', { hasText: 'Select' }).first().click(); await s.rest(600);
    await s.shot('585-select', { x: 760, y: 330, w: 900 }); await s.close();
    const k = await open(585); await k.board({ items: SEA({ title: 1 }) }); await quiet(k); await k.page.keyboard.press('?'); await k.rest(1200); await k.shot('585-keys', { x: 0, y: 330, w: 800 }); await k.close();
  },
  async 596() {
    const s = await open(596);
    for (const [title, items] of [['Garden', rows([[P('flowers-696'), T(0, 0, 360, 130), P('flowers-360')], [P('green-189'), P('green-306'), P('flowers-152')]])], ['Cabin trip', rows([[P('snow-906'), T(0, 0, 360, 130), P('green-434')], [P('home-431'), P('warm-553'), P('animals-1062')]])], ['By the sea', SEA({ title: 1 })]]) {
      await s.board({ title, items }); await s.rest(1500); if (title !== 'By the sea') { await s.cmd('new'); await s.rest(1500); }
    }
    await quiet(s); await s.cmd('library'); await s.rest(1500);
    // The boards that only ever were empty go, as they would with their own cross.
    await s.eval(() => { for (const e of document.querySelectorAll('li, [class*=card], [class*=tile]')) if (/^\s*New board Jan/.test(e.textContent) && e.textContent.length < 60) e.remove(); });
    await s.shot('596-boards', { w: 940 }); await s.close();
  },
  async 599() {
    const s = await open(599);
    copyFileSync(image('', 'sea-13').path, 'J:/cache/temp/IMG_0412.heic');
    await s.board({ items: [...rows([[P('sea-1050'), P('sea-870')]], { x: -400 }), F('generic', 'J:/cache/temp/IMG_0412.heic', 'IMG_0412.heic', 110, 10, 270, 190, 'image/heic')] }, { x: -60, y: 0, zoom: 1.5 }); await bare(s);
    await s.shot('599-retry', { x: 800, y: 400, w: 900 }); await s.close();
  },
  async 645() {
    const s = await open(645);
    await s.board({ items: SEA({ title: 1 }) }); await quiet(s);
    await s.page.mouse.move(520, 250); await s.page.keyboard.press('s'); await s.rest(700); await s.page.keyboard.type('a'); await s.rest(500); await s.shot('645-search', { x: 660, y: 380, w: 860 }); await s.page.keyboard.press('Escape'); await s.page.keyboard.press('Escape');
    await s.drop([tex()], 1100, 400); await s.rest(1500); await s.cmd('editDocument', await s.eval(() => window.mbrd.board.items.at(-1).id)); await s.rest(3000); await s.shot('645-latex', { y: 420, w: 1180 }); await s.close();
    const t = await open(645); await t.cmd('exampleBoard'); await t.rest(2500); await quiet(t); await t.shot('645-example', { y: 420, w: 1180 }); await t.close();
  },
  async 689() {
    const s = await open(689);
    await s.board({ items: rows([[P('sea-1050'), P('sea-870'), T(0, 0, 360, 130), P('sea-1069'), P('travel-77')], [TUNE(0, 0), PAINT, { ...PAINT, type: 'gap', w: 520 }, P('sea-846')], [P('dusk-867'), SHORE, P('sea-909'), WIKI, P('sea-626')]]).filter(c => c.type !== 'gap') }); await quiet(s);
    for (const n of ['jetty', 'headland', 'swell', 'jellyfish']) { const c = await s.card(n); await s.page.keyboard.down('Shift'); await s.page.mouse.click(c.x, c.y); await s.page.keyboard.up('Shift'); await s.rest(200); }
    await s.cmd('putInNewBoard', (await s.card('jetty')).id); await s.rest(1500);
    const id = await s.eval(() => window.mbrd.board.items.at(-1).id);
    await s.cmd('openBoard', id); await s.rest(1500); await s.cmd('arrangeAs', 'grid'); await s.cmd('rearrange'); await s.rest(1200); await s.cmd('fit'); await s.rest(1200); await s.cmd('editTitleText'); await s.rest(500); await s.page.keyboard.press('Control+a'); await s.page.keyboard.type('Shore'); await s.page.keyboard.press('Enter'); await s.rest(500); await s.page.mouse.click(30, 500); await s.sharp(); await s.shot('689-inside'); await s.peek('within');
    await s.cmd('leaveBoard'); await s.rest(2500); await s.page.mouse.click(30, 500); await s.rest(500); await s.peek('outside');
    const b = await s.eval(id => { const r = document.querySelector(`[data-id="${id}"]`).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, id); await s.shot('689-card', { ...b, w: 760 }); await s.close();
    const f = await open(689); await f.board({ items: SEA({ title: 1 }) }); await quiet(f);
    await f.cmd('find'); await f.rest(500); await f.page.keyboard.type('orange'); await f.rest(1500); await f.shot('689-colour', { y: 300, w: 820 }); await f.close();
  },
  async 704() {
    const s = await open(704);
    await s.board({ items: SEA({ title: 1 }) }); await quiet(s);
    await s.cmd('toggleMultiSelect'); await s.rest(500); for (const n of ['cliffs', 'white town', 'swell', 'Paint']) { const c = await s.card(n); await s.page.mouse.click(c.x, c.y); await s.rest(300); }
    await s.shot('704-select', { y: 0, w: 1000 }); await s.close();
  },
  async 725() {
    const s = await open(725);
    await s.board({ items: SEA({ title: 1 }) }); await quiet(s);
    await s.page.locator('#menu-btn').click(); await s.rest(700); await s.press('Settings'); await s.rest(700); await s.peek('settings'); await s.shot('725-settings', { x: 0, y: 0, w: 760 }); await s.close();
  },
  async 731() {
    const strip = [];
    for (const whimsy of [0, 1, 2]) {
      const s = await open(731, { phone: true, whimsy });
      await s.board({ items: SEA({ title: 1 }) }, { x: -40, y: 20, zoom: 0.8 }); await quiet(s); strip.push(await s.tall(`w${whimsy}`)); await s.close();
    }
    await strips('731-canvas', strip);
  },
  async 740() {
    const s = await open(740, { phone: true });
    await s.cmd('benchBoard'); await s.rest(3500); await quiet(s); await s.shot('740-bench', { y: 420 }); await s.close();
  },
  async 775() {
    const s = await open(775, { whimsy: 0, w: 1440, h: 900 });
    await s.board({ items: SEA({ title: 1 }) }); await quiet(s); await s.rest(1500); await s.shot('775-wallpaper'); await s.close();
    const t = await open(775, { whimsy: 0 });
    const body = await pack({ items: SEA({ title: 1 }), manifest: { app: 'mbrd 0.800' } });
    await t.eval(() => { delete window.showOpenFilePicker; window.showOpenFilePicker = undefined; }); const pick = t.page.waitForEvent('filechooser'); await t.cmd('open'); await (await pick).setFiles({ name: 'By the sea.mbrd', mimeType: 'application/vnd.mbrd+zip', buffer: body }); await t.rest(1500); await t.peek('newer'); await t.shot('775-newer', { w: 800 }); await t.close();
  },
  async 777() {
    const strip = [];
    for (const set of [['sea-1050', 'sea-846', 'sea-49'], ['flowers-696', 'flowers-360', 'flowers-976'], ['green-189', 'green-940', 'green-306']]) {
      const s = await open(777, { whimsy: 0, phone: true });
      await s.board({ items: rows([[T(0, 0, 330, 120)], ...set.map(p => [P(p)])], { high: 210 }), title: ['By the sea', 'Tulips', 'After rain'][strip.length] }, { x: 0, y: 0, zoom: 0.8 }); await quiet(s); strip.push(await s.tall(`p${strip.length}`)); await s.close();
    }
    await strips('777-phone', strip);
  },
  async 778() {
    const s = await open(778); await s.hide('#scale-bar'); await s.shot('778-hints', { y: 440, w: 1060 }); await s.close();
  },
  async 780() {
    const strip = [];
    for (const palette of ['papyrus', 'absinthe', 'orca']) {
      const s = await open(780, { w: 1120, h: 700, whimsy: 0, look: { palette, auto: false, vars: {} } });
      await s.page.mouse.move(600, 10); await s.hide('#scale-bar, .axis, #toolbar'); await s.rest(1500); strip.push(await s.peek(palette)); await s.close();
    }
    await strips('780-palettes', strip, 'left');
  },
  async 790() {
    const s = await open(790);
    await s.drop([await xlsx()]); await s.rest(1500); await s.cmd('openViewer', await s.eval(() => window.mbrd.board.items.at(-1).id)); await s.rest(1800); await s.shot('790-sheet', { x: 400, y: 250, w: 760 }); await s.close();
    const t = await open(790);
    await t.board({ items: rows([[P('sea-1050'), MODEL('Shell', 0, 0)]], { x: -350 }) }, { x: -40, y: 0, zoom: 1.5 }); await bare(t);
    await t.drop([{ name: 'Lantern.glb', type: 'model/gltf-binary', body: Buffer.alloc(90000, 3) }], 1000, 400); await t.rest(2500); await t.page.mouse.click(1250, 600); await t.shot('790-broken', { x: 760, y: 400, w: 1000 }); await t.close();
  },
  async 792() {
    const s = await open(792, { phone: true });
    await s.board({ items: SEA({ title: 1 }) }, { x: -40, y: 20, zoom: 0.8 }); await quiet(s);
    await s.page.locator('#menu-btn').click(); await s.rest(700); await s.press('Look'); await s.rest(700);
    const r = await s.page.locator('#sidebar input[type=range]:visible').first().boundingBox(); const cdp = await s.ctx.newCDPSession(s.page), y = r.y + r.height / 2;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: r.x + r.width / 2, y }] });
    for (let i = 1; i <= 10; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: r.x + r.width / 2 - i * 14, y }] }); await s.rest(60); }
    await s.rest(900); await s.peek('slide'); await s.shot('792-slider', { y: 190 }); await s.close();
  },
  async 798() {
    const s = await open(798);
    await s.board({ items: SEA({ title: 1 }) }); await quiet(s);
    const p = await s.card('swell'); await s.rightClick(p.x - 20, p.y - 30); await s.peek('short'); await s.shot('798-short', { x: 760, y: 540, w: 800 });
    await s.press('More options'); await s.rest(700); await s.shot('798-more', { x: 760, y: 280, w: 900 }); await s.close();
  },
  async 438() {
    const s = await open(438);
    await s.board({ items: [...SEA({ title: 1 }), VIDEO('jelly', 900, 0)] }); await quiet(s);
    await s.cmd('inventory'); await s.rest(1500); await s.shot('438-weight', { w: 860 }); await s.close();
  },
  async 317() {
    const strip = [];
    for (const whimsy of [1, 0]) { const s = await open(317, { phone: true, whimsy }); await s.board({ items: SEA({ title: 1 }) }); await quiet(s); strip.push(await s.tall(`feed${whimsy}`)); await s.cmd('canvas'); await s.rest(800); await s.view({ x: -40, y: 20, zoom: 0.8 }); strip.push(await s.tall(`canvas${whimsy}`)); await s.page.locator('#menu-btn').click(); await s.rest(800); strip.push(await s.tall(`menu${whimsy}`)); await s.close(); if (whimsy) await strips('317-phone', strip, 'top'); }
  },
  async 291() {
    const s = await open(291, { path: '/download.html' }); await s.rest(1500); await s.peek('download'); await s.shot('291-download'); await s.close();
  },
  async 1() {
    const s = await open(1);
    await s.board({ items: SEA({ low: [] }) }); await quiet(s); await s.shot('1-first'); await s.close();
  },
};

const SHOREAT = (x, y) => ({ ...SHORE, x, y, h: 170 });

/** The same place at Softish, the middle and Harsh, side by side. */
async function levels(n, name, board, view, opts = {}) {
  const files = [];
  for (const whimsy of [0, 1, 2]) {
    const s = await open(n, { w: 560, h: 1040, scale: 1.5, whimsy, ...opts });
    await s.board(board, view); await quiet(s);
    files.push(await s.peek(`whimsy${whimsy}`));
    await s.close();
  }
  await strips(name, files);
}

const want = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(scenes);
const queue = [...want];
await Promise.all(Array.from({ length: Number(process.env.LANES) || 1 }, async () => {
  while (queue.length) {
    const n = queue.shift(), t0 = Date.now();
    try { await scenes[n](); console.log(n, 'ok', Date.now() - t0); } catch (e) { console.log(n, 'FAILED', e.message.split('\n').slice(0, 4).join(' | ').slice(0, 400)); }
  }
}));
await closeAll();
process.exit(0);

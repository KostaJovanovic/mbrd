import { createRequire } from 'node:module';
import { openApp } from 'file:///J:/Projekti/mbrd/tools/shot.mjs';
const sharp = createRequire('J:/Projekti/mbrd/desktop/package.json')('sharp');
const DIR = 'J:/cache/temp/join-pics/', only = process.argv[2];
const purple = '#8b4fc4', green = '#1f7a5c', orange = '#b8501c';
const CSS = `
.mp-cur{position:fixed;z-index:60;color:var(--c);pointer-events:none}
.mp-cur svg{display:block;width:20px;height:20px;margin:-2px 0 0 -2px;fill:currentColor;stroke:var(--paper-card);stroke-width:1.6;stroke-linejoin:round;overflow:visible}
.mp-cur b{position:absolute;left:15px;top:17px;padding:3px 8px 3px;border-radius:var(--row-r);background:var(--c);color:#fff;font:600 12px/1.35 var(--font-body,Geist,sans-serif);white-space:nowrap}
.mp-cur.touch i{display:block;width:26px;height:26px;margin:-13px 0 0 -13px;box-sizing:border-box;border-radius:50%;background:color-mix(in srgb,var(--c) 30%,transparent);border:2.5px solid var(--c);outline:2px solid var(--paper-card);box-shadow:inset 0 0 0 2px var(--paper-card)}
.mp-cur.touch b{left:12px;top:12px}
.mp-sel{position:fixed;z-index:59;box-sizing:border-box;border:2px solid var(--c);border-radius:14px;pointer-events:none}
.mp-who{position:fixed;z-index:62;right:16px;top:14px;height:42px;box-sizing:border-box;display:flex;align-items:center;gap:4px;padding:0 7px;border:1px solid var(--panel-edge);border-radius:21px;background:var(--paper-card);box-shadow:var(--shadow-1)}
.mp-a{width:26px;height:26px;flex:none;border-radius:50%;display:grid;place-items:center;color:#fff;font:600 12px/1 Geist,sans-serif;background:var(--c)}
.mp-p{position:fixed;z-index:63;right:16px;top:64px;width:272px;box-sizing:border-box;padding:6px;border:1px solid var(--panel-edge);border-radius:var(--leaf);background:var(--paper-card);box-shadow:var(--shadow-2);color:var(--ink);font-size:14px}
.mp-r{height:34px;display:flex;align-items:center;gap:10px;padding:0 10px;border-radius:var(--row-r)}
.mp-r span{flex:1}.mp-r em{font-style:normal;color:var(--ink-3)}.mp-r .rm{color:var(--ink-2)}
.mp-r .mp-a{width:24px;height:24px;font-size:11px;margin-left:-4px}
.mp-r svg{width:16px;height:16px;margin:0 4px 0 0;color:var(--ink-3)}
.mp-r.hot{background:var(--paper-2)}
.mp-p hr{height:1px;border:0;margin:5px 10px;background:var(--rule)}
.phone .mp-who{right:12px;top:66px}
.phone .mp-p{left:8px;right:8px;top:auto;bottom:8px;width:auto;padding:8px;font-size:16px}
.phone .mp-r{height:48px;gap:14px}.phone .mp-r svg{width:20px;height:20px;margin:0 4px 0 0}.phone .mp-r .mp-a{width:28px;height:28px;font-size:13px}
.mp-deny{color:var(--ink-2)!important}
.mp-guest :is(#toolbar,#world,#sidebar,#timeline-strip,#toast,#nowplaying,[id$="-btn"],#zoom,#zoombar,.bar,#menu-btn,#history,#drawer-btn){visibility:hidden!important}
`;
const draw = ({ css, phone, view, cursors, purple, green, orange }) => {
  const s = new CSSStyleSheet(); s.replaceSync(css); document.adoptedStyleSheets.push(s);
  if (phone) document.body.classList.add('phone');
  const add = (cls, html, at) => { const e = document.createElement('div'); e.className = cls; e.innerHTML = html; if (at) e.style.cssText = at; document.body.append(e); return e; };
  const ico = n => `<svg class="ico" aria-hidden="true"><use href="assets/icons.svg#${n}"/></svg>`, face = (l, c) => `<div class="mp-a" style="--c:${c}">${l}</div>`;
  const box = id => document.querySelector(`.item[data-id="${id}"]`).getBoundingClientRect();
  if (view === 'join' || view === 'wait') {
    // Nothing of the board is on a guest's screen before they are let in.
    for (const e of document.body.children) if (!['DIALOG', 'SCRIPT'].includes(e.tagName) && !e.querySelector('#world') && e.id !== 'wallpaper') e.style.visibility = 'hidden';
    for (const e of document.querySelectorAll('#world *, #mobile-feed, svg:not(dialog svg)')) e.style.visibility = 'hidden';
    const q = i => document.getElementById(i), d = q('ask'); q('ask-keep').hidden = true; q('ask-go').className = 'primary'; q('ask-cancel').textContent = 'Cancel';
    if (view === 'join') { q('ask-title').textContent = 'Join the board'; q('ask-body').textContent = 'Your name'; q('ask-field').hidden = false; q('ask-field').value = 'Ana'; q('ask-go').textContent = 'Join'; }
    else { q('ask-title').textContent = 'Waiting to be let in'; q('ask-body').textContent = 'The owner has been asked.'; q('ask-field').hidden = true; q('ask-go').hidden = true; }
    d.showModal(); if (view === 'wait') document.activeElement.blur(); return;
  }
  for (const [id, fx, fy, name, c, touch, picked] of cursors) {
    const r = box(id); if (picked) add('mp-sel', '', `--c:${c};left:${r.x - 6}px;top:${r.y - 6}px;width:${r.width + 12}px;height:${r.height + 12}px`);
    add('mp-cur' + (touch ? ' touch' : ''), (touch ? '<i></i>' : '<svg viewBox="0 0 20 20"><path d="M2 2l5.6 15.2 2.6-6.4 6.4-2.6z"/></svg>') + `<b>${name}</b>`, `--c:${c};left:${r.x + r.width * fx}px;top:${r.y + r.height * fy}px`);
  }
  add('mp-who', face('K', green) + face('A', purple) + face('M', orange));
  if (view === 'board') { const t = document.getElementById('toast'); t.replaceChildren(); t.innerHTML = '<div class="toast-line is-staying">Petra wants to join<button class="toast-act">Allow</button><button class="toast-act mp-deny">Deny</button></div>'; }
  if (view === 'people') add('mp-p', `<div class="mp-r">${face('K', green)}<span>Kosta</span><em>Host</em></div><div class="mp-r">${face('A', purple)}<span>Ana</span><div class="rm">Remove</div></div><div class="mp-r">${face('M', orange)}<span>Marko</span><em>Looking</em><div class="rm">Remove</div></div><hr>
    <div class="mp-r">${ico('i-pen')}<span>Copy link to edit</span></div><div class="mp-r">${ico('i-eye')}<span>Copy link to look</span></div><div class="mp-r">${ico('i-reload')}<span>New link</span></div><hr><div class="mp-r">${ico('i-power')}<span>Stop hosting</span></div>`);
};
const shot = async (phone, view) => {
  const { page, close } = await openApp({ context: phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 } });
  try {
    const guest = view === 'join' || view === 'wait'; if (!guest) { await page.evaluate(() => window.mbrd.cmds.exampleBoard()); await page.waitForFunction(() => window.mbrd.board.items.length > 8); }
    if (phone && !guest) { await page.evaluate(() => window.mbrd.cmds.canvas()); await page.waitForTimeout(400); await page.evaluate(() => window.mbrd.cmds.zoomToItems?.(['ex-pink-8-2', 'ex-pink-6-2', 'ex-white-3-2'])); }
    await page.waitForTimeout(500); await page.waitForFunction(() => [...document.querySelectorAll('.item img')].every(i => i.complete && i.naturalWidth > 0)).catch(() => console.log('a picture is still missing'));
    if (view === 'menu') {
      await page.evaluate(() => { const b = document.querySelector('#sidebar-btn, #menu-btn, [aria-controls="sidebar"], [data-cmd="toggleSidebar"]'); b ? b.click() : window.mbrd.cmds.sidebar?.(); }); await page.waitForTimeout(500);
      console.log('menu row', await page.evaluate(() => { const row = document.querySelector('#sidebar [data-cmd="library"]'); if (!row) return 'no row'; const n = row.cloneNode(true); n.dataset.cmd = 'host'; n.removeAttribute('id'); const use = n.querySelector('use'); use.closest('svg').setAttribute('viewBox', '0 0 24 24'); use.closest('svg').innerHTML = '<g fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="4"/><path d="M2 20.5c0-3.9 3.1-6.5 7-6.5s7 2.6 7 6.5M16 4.4a4 4 0 0 1 0 7.2M18.6 14.6c2.1.9 3.4 3 3.4 5.9"/></g>'; const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT); let t; while ((t = w.nextNode())) if (t.data.trim()) { t.data = 'Host'; break; } row.after(n); document.activeElement.blur(); return n.outerHTML.slice(0, 300); }));
    } else await page.evaluate(draw, { css: CSS, phone, view, purple, green, orange, cursors: phone ? [['ex-pink-8-2', .5, .55, 'Ana', purple, false, true], ['ex-pink-6-2', .45, .5, 'Marko', orange, true]] : [['ex-pink-8-2', .5, .5, 'Ana', purple, false, true], ['ex-orange-6-0', .4, .55, 'Marko', orange, true]] });
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${DIR}${phone ? 'phone' : 'desk'}-${view}.png` });
  } finally { await close(); }
};
const views = ['board', 'people', 'join', 'wait', 'menu'], jobs = [false, true].flatMap(p => views.map(v => [p, v])).filter(([p, v]) => !only || only.split(',').includes((p ? 'phone-' : 'desk-') + v));
for (let i = 0; i < jobs.length; i += 3) await Promise.all(jobs.slice(i, i + 3).map(j => shot(...j).catch(e => console.log(j.join(' '), e.message.slice(0, 300)))));
// Phones side by side, and the two states of the pop-up.
const row = async (names, out, crop) => { const parts = await Promise.all(names.map(async n => { let s = sharp(DIR + n + '.png'); if (crop) s = s.extract(crop); return s.toBuffer({ resolveWithObject: true }); })); const gap = 40, w = parts.reduce((n, p) => n + p.info.width, 0) + gap * (parts.length - 1), h = Math.max(...parts.map(p => p.info.height)); let x = 0; const at = parts.map(p => { const o = { input: p.data, left: x, top: 0 }; x += p.info.width + gap; return o; }); await sharp({ create: { width: w, height: h, channels: 3, background: '#808080' } }).composite(at).webp({ quality: 88 }).toFile(DIR + out); };
await row(['phone-board', 'phone-people', 'phone-join', 'phone-wait'], 'phone.webp');
await row(['desk-join', 'desk-wait'], 'join.webp', { left: 680, top: 400, width: 1200, height: 800 });
for (const [n, o] of [['desk-board', 'board'], ['desk-people', 'people'], ['desk-menu', 'menu']]) await (n === 'desk-menu' ? sharp(DIR + n + '.png').extract({ left: 0, top: 0, width: 700, height: 800 }) : sharp(DIR + n + '.png')).webp({ quality: 88 }).toFile(DIR + o + '.webp');

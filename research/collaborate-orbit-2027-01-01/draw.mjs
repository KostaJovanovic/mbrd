// Draws the mock-ups: node research/collaborate-orbit-2027-01-01/draw.mjs. The pictures are the
// real app with mock.js put in it; live.html is mock.js by itself, with what it needs inside.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { openApp } from '../../tools/shot.mjs';
const sharp = createRequire(new URL('../../desktop/package.json', import.meta.url))('sharp');
const here = new URL('./', import.meta.url), web = new URL('../../web/', import.meta.url);
const js = readFileSync(new URL('mock.js', here), 'utf8'), css = readFileSync(new URL('mock.css', here), 'utf8');
const TOKENS = ['--paper-card', '--paper-2', '--paper-3', '--ink', '--ink-2', '--ink-3', '--panel-edge', '--rule', '--leaf', '--shadow-1', '--shadow-2', '--item-shadow', '--item-border', '--accent', '--accent-fg', '--font-body', '--font-display', '--t-body'];
const HIDE = '#people,#chat-btn,#live-side{display:none!important}';
async function app(context, dark) {
  const a = await openApp({ context });
  if (dark) { await a.page.evaluate(() => localStorage.setItem('mbrd.force-dark', 'on')); await a.page.reload(); await a.page.waitForFunction(() => !!window.mbrd?.board && !document.getElementById('splash') && window.mbrd.board.items.length > 0); }
  await a.page.evaluate(() => window.mbrd.cmds.exampleBoard());
  await a.page.waitForFunction(() => window.mbrd.board.items.length > 50);
  await a.page.evaluate(([css, js]) => {
    window.ORBIT_STILL = true;
    const s = new CSSStyleSheet(); s.replaceSync(css); document.adoptedStyleSheets.push(s);
    new Function(js)();
    window.put = (node, style) => { node.classList.add('om-put'); node.style.cssText += ';position:fixed;z-index:9999;' + style; document.body.append(node); };
    window.scrim = () => put(document.createElement('div'), 'z-index:9998;inset:0;background:color-mix(in srgb, var(--scrim) 34%, transparent)');
  }, [css + HIDE, js]);
  // The photos of the board, and the toast of opening it gone.
  await a.page.waitForFunction(() => document.querySelectorAll('.item img').length > 24 && [...document.querySelectorAll('.item img')].every(i => i.complete && i.naturalWidth) && !document.querySelector('#toast.is-on, #toast.show'));
  return a;
}
const shot = async (page, name, run) => {
  await page.evaluate(() => document.querySelectorAll('.om-put').forEach(n => n.remove()));
  await page.evaluate(run);
  await page.waitForFunction(() => [...document.querySelectorAll('.om-put img')].every(i => i.complete && i.naturalWidth));
  const png = await page.screenshot();
  await sharp(png).webp({ quality: 88 }).toFile(new URL(name, here).pathname.slice(1));
  console.log(name);
};
const MID = 'left:50%;top:50%;translate:-50% -50%', CORNER = 'top:14px;right:16px';
const desk = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5 };
await Promise.all([
  (async () => {
    const { page, close } = await app(desk);
    try {
      const tokens = await page.evaluate(t => t.map(k => `${k}:${getComputedStyle(document.documentElement).getPropertyValue(k)}`).join(';'), TOKENS);
      await shot(page, '1-button.webp', `put(orbitMock.button(5, true), '${CORNER}')`);
      for (const [k, pick] of [['orbit', 3], ['garden', -1], ['planets', -1], ['letters', -1]]) await shot(page, `2-${k}.webp`, `put(orbitMock.button(5), '${CORNER}'); scrim(); put(orbitMock.popup({ kind: '${k}', picked: ${pick} }), '${MID}')`);
      await shot(page, '3-chat.webp', `put(orbitMock.chat(), 'top:14px;right:14px;bottom:' + (innerHeight - document.getElementById('timeline-strip').getBoundingClientRect().top + 14) + 'px')`);
      await shot(page, '4-before.webp', `scrim(); put(orbitMock.popup({ kind: 'letters', n: 1,hosting: false }), '${MID}')`);
      await shot(page, '7-waiting.webp', `put(orbitMock.button(5, true), '${CORNER}'); scrim(); put(orbitMock.popup({ kind: 'letters', waiting: 12 }), '${MID}')`);
      await shot(page, '7-waiting-closed.webp', `put(orbitMock.button(5, true), '${CORNER}'); put(orbitMock.card(12), 'top:68px;right:16px')`);
      await shot(page, '8-even.webp', `put(orbitMock.button(8), '${CORNER}'); scrim(); const b = orbitMock.popup({ kind: 'letters', n: 8, waiting: false }); put(b, '${MID}'); b.show(true)`);
      await shot(page, '8-person.webp', `put(orbitMock.button(5), '${CORNER}'); scrim(); const b = orbitMock.popup({ kind: 'letters', waiting: false }); put(b, '${MID}'); b.show(false, 3)`);
      live(tokens);
    } finally { await close(); }
  })(),
  (async () => { const { page, close } = await app(desk, true); try { await shot(page, '5-dark.webp', `put(orbitMock.button(8), '${CORNER}'); scrim(); put(orbitMock.popup({ kind: 'letters', n: 8,waiting: false, chat: true }), '${MID}')`); } finally { await close(); } })(),
  (async () => { const { page, close } = await app({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true }); try { await shot(page, '6-phone.webp', `put(orbitMock.button(5), 'top:66px;right:12px'); scrim(); put(orbitMock.popup({ kind: 'letters' }), '${MID};width:366px')`);
    await shot(page, '7-waiting-phone.webp', `put(orbitMock.button(5, true), 'top:66px;right:12px'); scrim(); put(orbitMock.popup({ kind: 'letters', waiting: 12 }), '${MID};width:366px')`);
    await shot(page, '8-phone.webp', `put(orbitMock.button(8), 'top:66px;right:12px'); scrim(); const b = orbitMock.popup({ kind: 'letters', n: 8, waiting: false }); put(b, '${MID};width:366px'); b.show(true, 4)`);
    // What a finger gets, the smallest anybody is in two minutes of orbiting, and who the small card covers.
    console.log(JSON.stringify(await page.evaluate(() => {
      const box = document.querySelector('.om-box'), r = n => n.getBoundingClientRect(), out = {};
      const covered = new Set();
      for (let i = 1; i < 8; i++) { box.show(true, i); const w = r(box.querySelector('.om-who')); [...box.querySelectorAll('.om-p')].forEach(p => [...p.querySelectorAll('i, span')].forEach(q => { const a = r(q), x = Math.min(a.right, w.right) - Math.max(a.left, w.left), y = Math.min(a.bottom, w.bottom) - Math.max(a.top, w.top); if (x > 1 && y > 1) covered.add(`${p.textContent} by ${i}: ${Math.round(x)}x${Math.round(y)}`); })); }
      for (const b of box.querySelectorAll('button:not(.om-p)')) out[b.textContent || 'close'] = `${Math.round(r(b).width)}x${Math.round(r(b).height)}`;
      box.show(false); let w = 99, h = 99, left = 99;
      for (let s = 0; s < 120; s += 0.5) { box.seek(s); for (const p of box.querySelectorAll('.om-p')) { const k = Number(/scale\((.*?)\)/.exec(p.style.transform)[1]); w = Math.min(w, r(p.querySelector('i')).width + 16 * k); h = Math.min(h, r(p).height + 10 * k); left = Math.min(left, r(p).left - r(box).left, r(box).right - r(p).right); } }
      return { ...out, person: `${Math.round(w)}x${Math.round(h)}`, 'nearest to the edge': Math.round(left), covered: [...covered], box: Math.round(r(box).height) };
    }), null, 1)); } finally { await close(); } })(),
]);

function live(tokens) {
  const b64 = (path, type) => `data:${type};base64,${readFileSync(new URL(path, web)).toString('base64')}`;
  const names = [...new Set([...js.matchAll(/'((?:green|pink|orange|blue|red|purple|yellow)-\d+-\d+)'/g)].map(m => m[1]))];
  const sprite = readFileSync(new URL('assets/icons.svg', web), 'utf8');
  const icons = ['people', 'close', 'pen', 'eye', 'reload', 'chat', 'power', 'duplicate', 'keyboard', 'arrow-up'].map(n => new RegExp(`<symbol id="i-${n}"[\\s\\S]*?</symbol>`).exec(sprite)?.[0] ?? '').join('');
  const img = Object.fromEntries(names.map(n => [n, b64(`assets/img/wallpaper/${n}.avif`, 'image/avif')]));
  writeFileSync(new URL('live.html', here), `<meta charset="utf-8"><title>Collaborate, moving</title><style>@font-face{font-family:Geist;font-weight:100 900;src:url(${b64('assets/fonts/geist-latin.woff2', 'font/woff2')})}
.om-all{${tokens};display:grid;justify-items:center;gap:12px}.om-pick{display:flex;flex-wrap:wrap;justify-content:center;gap:4px 20px;font:500 14px/1 Geist,sans-serif}.om-pick div{display:flex;gap:4px}.om-pick button{height:32px;padding:0 12px;border:0;border-radius:8px;background:transparent;color:var(--foreground,#222);font:inherit;cursor:pointer}.om-pick button[aria-pressed=true]{background:var(--foreground,#222);color:var(--background,#fff)}
${css}</style><svg width="0" height="0" style="position:absolute">${icons}</svg><div class="om-all"><div class="om-pick"><div id="k"></div><div id="n"></div></div><div id="at"></div></div>
<script>window.ORBIT_IMG=${JSON.stringify(img)};</script><script>${js}</script><script>
let kind='letters',n=5;const row=(id,all,now,set)=>{const r=document.getElementById(id);r.replaceChildren(...all.map(([v,w])=>{const b=document.createElement('button');b.textContent=w;b.setAttribute('aria-pressed',String(v===now()));b.onclick=()=>{set(v);draw()};return b}))};
function draw(){row('k',[['letters','Letters'],['orbit','A Circles'],['garden','B Flowers'],['planets','C Stones']],()=>kind,v=>kind=v);row('n',[[1,'1'],[3,'3'],[5,'5'],[8,'8']],()=>n,v=>n=v);document.getElementById('at').replaceChildren(orbitMock.popup({kind,n}))}draw();</script>`);
}

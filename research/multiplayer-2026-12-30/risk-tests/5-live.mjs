// The PC and the phone joined by a real WebRTC channel, on two networks. The cable only starts the pages,
// swaps the introductions (the introducer's job later) and plays the finger. Run after build-phone.mjs, with the test app in front.
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { connect, sleep } from 'file:///J:/Projekti/mbrd/research/phone-harness/cdp2.mjs';
const { chromium } = createRequire('J:/Projekti/mbrd/desktop/package.json')('playwright');
setTimeout(() => { console.log('gave up after 110 s'); process.exit(1); }, 110000);
const c = await connect(9333), br = await chromium.launch({ channel: 'msedge' }), ed = readFileSync('ed-phone.js', 'utf8');
const med = a => a.sort((x, y) => x - y)[a.length >> 1], r1 = v => Math.round(v * 10) / 10;
const RTC = `(() => {
  window.on = {}; window.all = []; const bare = p => p.localDescription.sdp.replace(/a=candidate.*\\r\\n/g, '');
  const mk = i => { const p = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }] }), o = all[i] = { p, cands: [] }; p.onicecandidate = e => { if (e.candidate?.candidate) o.cands.push(e.candidate.toJSON()); }; p.ondatachannel = e => hold(o, e.channel); return o; };
  const hold = (o, ch) => { o.ch = ch; ch.onmessage = e => { const m = JSON.parse(e.data); on[m.k]?.(m); }; };
  on.ping = m => ch.send(JSON.stringify({ k: 'pong', t: m.t }));
  window.offer = async i => { const o = mk(i); hold(o, o.p.createDataChannel('b')); await o.p.setLocalDescription(); return bare(o.p); };
  window.answer = async (i, sdp) => { const { p } = mk(i); await p.setRemoteDescription({ type: 'offer', sdp }); await p.setLocalDescription(); return bare(p); };
  window.accept = (i, sdp) => all[i].p.setRemoteDescription({ type: 'answer', sdp });
  window.cands = () => all.map(o => o.cands);
  window.knock = (lists, late) => lists.forEach((l, i) => setTimeout(() => l.forEach(k => all[i].p.addIceCandidate(k).catch(() => {})), late[i]));
  window.open1 = () => all.findIndex(o => o.ch?.readyState === 'open');
  window.keep = i => { window.ch = all[i].ch; all.forEach((o, n) => { if (n !== i) o.p.close(); }); };
  window.way = async i => { const s = [...(await all[i].p.getStats()).values()], w = s.find(x => x.type === 'candidate-pair' && x.nominated && x.state === 'succeeded'); if (!w) return 'unknown'; const of = id => { const x = s.find(y => y.id === id); return x.candidateType + '/' + x.protocol; }; return of(w.localCandidateId) + ' to ' + of(w.remoteCandidateId); };
})();1`;
const outside = lists => new Set(lists.flat().filter(k => / typ srflx/.test(k.candidate)).map(k => k.candidate.split(' ')[4]));
// Which side knocks first decides whether a network lets the other in, and nobody can know which: so both ways at once.
async function join(pc) {
  const J = JSON.stringify, D = e => pc.evaluate(e), late = [[600, 0], [0, 600]];
  await D(RTC); await c.ev(RTC);
  for (const i of [0, 1]) await D(`accept(${i}, ${J(await c.ev(`answer(${i}, ${J(await D(`offer(${i})`))})`))})`);
  let A, B; for (let n = 0; n < 40; n++) { A = await D('cands()'); B = await c.ev('cands()'); if ([...A, ...B].every(l => l.some(k => / srflx/.test(k.candidate)))) break; await sleep(100); }
  // Addresses are compared here and never printed.
  console.log('different networks:', ![...outside(A)].some(x => outside(B).has(x)) && outside(A).size > 0 && outside(B).size > 0);
  const t = Date.now(); await Promise.all([c.ev(`knock(${J(A)}, ${J(late.map(l => l[1]))})`), D(`knock(${J(B)}, ${J(late.map(l => l[0]))})`)]);
  for (let n = 0; n < 150; n++) { const i = await D('open1()'); if (i >= 0 && await c.ev(`all[${i}].ch?.readyState`) === 'open') { console.log('joined in', Date.now() - t, 'ms,', await D(`way(${i})`), '|', ['phone', 'PC'][i], 'knocked first'); await D(`keep(${i})`); await c.ev(`keep(${i})`); return; } await sleep(100); }
  throw new Error('no connection');
}
try {
  const pc = await br.newPage({ viewport: { width: 640, height: 620 } }); pc.on('pageerror', e => console.log('pc error', e.message)); await pc.setContent('<!doctype html><body></body>');
  await c.send('Page.enable'); await c.send('Runtime.enable'); await c.send('Page.navigate', { url: 'https://app/patch.html' }); await sleep(1200);
  await c.ev(`(async () => { const h = await (await fetch('/index.html')).text(); history.replaceState(null, '', '/#bench'); document.open(); document.write(h.replace(/<script[^>]*src="[^"]*app\\.js"[^>]*><\\/script>/, '')); document.close(); })()`); await sleep(1500);
  await c.ev('(() => {' + readFileSync('app-phone.js', 'utf8') + '\n})()');
  for (let i = 0; i < 30 && !await c.ev('!!window.x && !document.getElementById("splash")'); i++) await sleep(300);
  await c.ev(`(async () => { await x.buildStandardBoard(${readFileSync('pics.json', 'utf8')}); document.querySelector('#sidebar.is-open .sheet-close, #sidebar.is-open [aria-label*="lose"]')?.click(); x.setBoardMode('desktop'); })()`);
  await join(pc);
  const pings = await pc.evaluate(async () => { const a = []; for (let i = 0; i < 60; i++) { a.push(await new Promise(r => { const t = performance.now(); window.on.pong = () => r(performance.now() - t); window.ch.send(JSON.stringify({ k: 'ping' })); })); await new Promise(r => setTimeout(r, 40)); } return a; });
  console.log('there and back: median', r1(med(pings)), 'ms, 57th of 60', r1(pings[56]), ', worst', r1(pings.at(-1)));

  const start = await c.ev(`(async () => {
    const pics = x.board.items.filter(i => i.type === 'image'), far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    window.mine = pics[12]; const near = pics.filter(i => i !== mine).sort((a, b) => far(a, mine) - far(b, mine)).slice(0, 3);
    mbrd.cmds.zoomToItems([mine, ...near].map(i => i.id)); await new Promise(r => setTimeout(r, 1500)); x.select([mine.id]); await new Promise(r => setTimeout(r, 500));
    window.card = document.querySelector('.item[data-id="' + mine.id + '"]'); window.ring = document.querySelector('#item-rings .item-ring');
    window.mid = e => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; };
    window.took = []; window.came = []; on.d = m => { const q = performance.now(); came.push(q); x.layNarrow(m.d); took.push(performance.now() - q); };
    return { zoom: mbrd.vp.zoom, spot: mid(card), ring: !!ring, theirs: near.map(({ id, x, y, w, h, rot, z }) => ({ id, x, y, w, h, rot, z })) }; })()`);
  console.log('zoom', r1(start.zoom * 100) + '%, frame found', start.ring);
  // Three friends on the PC: each card goes round in a slow circle, 60 times a second.
  await pc.evaluate(cards => { const was = cards.map(k => ({ ...k })); let n = 0; window.sent = 0; window.go = () => { window.tick = setInterval(() => { n++; const changed = {}; cards.forEach((k, i) => { const a = n / 45 + i * 2, to = { ...k, x: k.x + 70 * (Math.cos(a) - Math.cos(i * 2)), y: k.y + 70 * (Math.sin(a) - Math.sin(i * 2)) }; changed[k.id] = [JSON.stringify(was[i]), JSON.stringify(to)]; was[i] = to; }); window.sent++; window.ch.send(JSON.stringify({ k: 'd', d: { desktop: { changed } } })); }, 16); };
    window.last = () => was.map(({ id, x, y }) => [id, x, y]); window.on.mine = m => { window.theirs = m.at; window.heard = (window.heard ?? 0) + 1; }; }, start.theirs);
  const watch = `(() => { gaps = []; let l = 0; go = true; const f = t => { if (l) gaps.push(t - l); l = t; if (go) requestAnimationFrame(f); }; requestAnimationFrame(f); })()`;
  await c.ev('window.gaps = []; window.go = false; 1'); await c.ev(watch); await pc.evaluate(() => window.go()); await sleep(10000);
  console.log('friends move, nobody touches:', await c.ev(`(() => { go = false; const g = gaps.slice(), b = came.slice(1).map((v, i) => v - came[i]).sort((p, q) => p - q), t = took.slice().sort((p, q) => p - q); return g.length + ' frames, late ' + g.filter(v => v > 25).length + ', worst ' + Math.max(...g).toFixed(0) + ' ms | ' + came.length + ' changes came, waits between them over 50 ms: ' + b.filter(v => v > 50).length + ', longest ' + b.at(-1).toFixed(0) + ' ms | taking one in ' + t[t.length >> 1].toFixed(1) + ' ms, worst ' + t.at(-1).toFixed(1); })()`));
  // The finger, with the friends still going. Each frame: how far the card and its frame are from where the finger puts them.
  await c.ev(`(() => { window.finger = null; document.addEventListener('pointermove', e => { finger = [e.clientX, e.clientY]; }, true); })()`);
  for (let round = 1; round <= 2; round++) {
    // The second time nobody else moves, to compare.
    if (round === 2) { await pc.evaluate(() => clearInterval(window.tick)); await sleep(500); }
    const spot = await c.ev(`(() => { ring = document.querySelector('#item-rings .item-ring'); return mid(card); })()`); await c.ev(`window.off = []; window.apart = []; window.at0 = ${JSON.stringify(spot)}; finger = null; 1`); await c.ev(watch);
    await c.ev(`(() => { const f = () => { if (!go) return; if (finger) { const k = mid(card), r = mid(ring); off.push(Math.hypot(k[0] - finger[0], k[1] - finger[1])); apart.push(Math.hypot(k[0] - r[0], k[1] - r[1])); ch.send(JSON.stringify({ k: 'mine', at: [mine.x, mine.y] })); } requestAnimationFrame(f); }; requestAnimationFrame(f); })()`);
    const t0 = Date.now(); await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: spot[0], y: spot[1] }] }); let p = spot;
    for (let i = 1; i <= 420; i++) { const w = t0 + i * 16 - Date.now(); if (w > 0) await sleep(w); p = [spot[0] + 70 * Math.sin(i / 40), spot[1] + 60 * Math.sin(i / 27)]; void c.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: p[0], y: p[1] }] }); }
    const res = await c.ev(`(() => { go = false; const s = a => { a = a.slice().sort((p, q) => p - q); return 'median ' + a[a.length >> 1].toFixed(1) + ', worst ' + a.at(-1).toFixed(1) + ' px'; }; return 'card from finger ' + s(off) + ' | frame from card ' + s(apart) + ' | ' + gaps.length + ' frames, late ' + gaps.filter(v => v > 25).length; })()`);
    if (round === 1) writeFileSync('live-drag.jpg', Buffer.from((await c.send('Page.captureScreenshot', { format: 'jpeg', quality: 60 })).data, 'base64'));
    await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const after = []; for (let i = 0; i < 6; i++) { after.push(r1(await c.ev('(() => { const k = mid(card), r = mid(ring); return Math.hypot(k[0] - r[0], k[1] - r[1]); })()'))); await sleep(150); }
    console.log('drag', round + ':', res, '| let go, frame from card:', after.join(' '));
  }
  await pc.evaluate(() => clearInterval(window.tick)); await sleep(800);
  const P = await c.ev(`(() => { ch.send(JSON.stringify({ k: 'mine', at: [mine.x, mine.y] })); return { mine: [mine.x, mine.y], theirs: ${JSON.stringify(start.theirs.map(t => t.id))}.map(id => { const i = x.byId(id); return [id, i.x, i.y]; }), came: came.length }; })()`); await sleep(500);
  const D = await pc.evaluate(() => ({ mine: window.theirs, theirs: window.last(), sent: window.sent, heard: window.heard }));
  console.log('ends the same: friends', JSON.stringify(P.theirs) === JSON.stringify(D.theirs), '| mine', JSON.stringify(P.mine) === JSON.stringify(D.mine), '| sent', D.sent, 'came', P.came, '| heard from the phone', D.heard);

  // Both write in one document.
  await c.send('Page.navigate', { url: 'https://app/patch.html' }); await sleep(1200); await pc.setContent('<!doctype html><body></body>');
  await c.ev(`(async () => { for (const f of ['editor', 'viewer']) { const s = new CSSStyleSheet(); s.replaceSync(await (await fetch('/assets/css/' + f + '.css')).text()); document.adoptedStyleSheets.push(s); } })()`);
  await join(pc); await c.ev(ed + ';1'); await pc.addScriptTag({ content: ed });
  const wire = `(() => { window.relay = u => ch.send(JSON.stringify({ k: 'y', u })); on.y = m => recv(m.u); })();1`; await c.ev(wire); await pc.evaluate(wire);
  await pc.evaluate(() => window.start(null, 2)); await c.ev(`start(${JSON.stringify('# Trip\n\nFirst paragraph.\n\n- milk\n- bread\n\nLast paragraph.\n')}, 1)`); await sleep(1000); await pc.evaluate(() => window.open());
  const put = `(w => { const el = [...document.querySelectorAll('.ed-b')].find(e => e.textContent.startsWith(w)), r = document.createRange(); r.selectNodeContents(el); r.collapse(false); el.closest('[contenteditable]').focus(); const s = getSelection(); s.removeAllRanges(); s.addRange(r); })`;
  const at = async (p, d) => { await c.ev(`${put}(${JSON.stringify(p)})`); await pc.evaluate(([f, w]) => (0, eval)(f)(w), [put, d]); };
  const K = {}; [['qwertzuiop', 39, 314, 71.3], ['asdfghjkl', 75, 417, 71.3], ['yxcvbnm', 146, 520, 71.3]].forEach(([row, x, y, d]) => [...row].forEach((k, n) => { K[k] = [x + n * d, y]; })); K[' '] = [395, 623];
  const thumb = words => new Promise((ok, no) => execFile('adb', ['shell', [...words].map(k => `input tap ${Math.round(K[k][0] * 2)} ${Math.round(K[k][1] * 2 + 1500)}`).join('; ')], e => (e ? no(e) : ok())));
  const say = async (what, ...want) => { await sleep(1500); const A = await c.ev('state()'), B = await pc.evaluate(() => window.state()); console.log(what + ': same text', A.shared === B.shared, '| shown as shared', A.shown === A.shared && B.shown === B.shared, '|', want.map(w => `"${w}" ${A.shared.toLowerCase().includes(w) ? 'whole' : 'NOT AS TYPED'}`).join(', ')); };
  await at('First', 'Last'); await sleep(1500);
  await Promise.all([thumb(' hello from my phone '), pc.keyboard.type(' Meanwhile the PC types on and on here', { delay: 110 })]); await say('different paragraphs', 'hello from my phone', 'meanwhile the pc types on and on here');
  await at('First', 'First'); await pc.keyboard.press('Home'); await Promise.all([thumb('and some more '), pc.keyboard.type('Start of the line. ', { delay: 130 })]); await say('same line', 'and some more', 'start of the line. ');
  writeFileSync('live-type.jpg', Buffer.from((await c.send('Page.captureScreenshot', { format: 'jpeg', quality: 60 })).data, 'base64'));
} catch (e) { console.log('STOPPED:', e.message.slice(0, 400)); } finally { await br.close(); await c.send('Page.navigate', { url: 'https://app/' }); await sleep(500); c.close(); }
process.exit(0);

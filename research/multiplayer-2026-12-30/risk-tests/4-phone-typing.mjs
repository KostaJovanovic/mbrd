import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { connect, sleep } from 'file:///J:/Projekti/mbrd/research/phone-harness/cdp2.mjs';
const { chromium } = createRequire('J:/Projekti/mbrd/desktop/package.json')('playwright');
setTimeout(() => { console.log('gave up after 75 s'); process.exit(1); }, 75000);
const c = await connect(9333), br = await chromium.launch({ channel: 'msedge' }), js = readFileSync('ed-phone.js', 'utf8');
try {
  await c.send('Page.enable'); await c.send('Runtime.enable'); await c.send('Page.navigate', { url: 'https://app/patch.html' }); await sleep(1200);
  await c.ev(`(async () => { for (const f of ['editor', 'viewer']) { const s = new CSSStyleSheet(); s.replaceSync(await (await fetch('/assets/css/' + f + '.css')).text()); document.adoptedStyleSheets.push(s); } })()`);
  const pc = await br.newPage({ viewport: { width: 640, height: 620 } }); pc.on('pageerror', e => console.log('pc error', e.message)); await pc.setContent('<!doctype html><body></body>');
  let live = 0, a = Promise.resolve(), b = Promise.resolve();
  await c.send('Runtime.addBinding', { name: 'relay' }); c.on('Runtime.bindingCalled', p => { live++; a = a.then(() => pc.evaluate(u => window.recv(u), p.payload)).then(() => live--); });
  await pc.exposeFunction('relay', u => { live++; b = b.then(() => sleep(25)).then(() => c.ev(`recv(${JSON.stringify(u)})`)).then(() => live--); });
  await c.ev(js + ';1'); await pc.addScriptTag({ content: js });
  await pc.evaluate(() => window.start(null, 2)); await c.ev(`start(${JSON.stringify('# Trip\n\nFirst paragraph.\n\n- milk\n- bread\n\nLast paragraph.\n')}, 1)`);
  const settle = async () => { for (let i = 0; i < 80; i++) { await sleep(60); if (!live) return; } console.log('never settled'); }; await settle(); await pc.evaluate(() => window.open());
  const put = `(w => { const el = [...document.querySelectorAll('.ed-b')].find(e => e.textContent.startsWith(w)), r = document.createRange(); r.selectNodeContents(el); r.collapse(false); el.closest('[contenteditable]').focus(); const s = getSelection(); s.removeAllRanges(); s.addRange(r); })`;
  const at = async (p, d) => { await c.ev(`${put}(${JSON.stringify(p)})`); await pc.evaluate(([f, w]) => (0, eval)(f)(w), [put, d]); };
  const say = async (what, ...want) => { await settle(); await sleep(150); await settle(); const P = await c.ev('state()'), D = await pc.evaluate(() => window.state()); console.log(what + ':', '| same text:', P.shared === D.shared, '| shown as shared:', P.shown === P.shared && D.shown === D.shared, '| same page:', P.page === D.page); return P.shared; };
  // The phone's own keyboard, tapped key by key.
  const K = {}; [['qwertzuiop', 39, 314, 71.3], ['asdfghjkl', 75, 417, 71.3], ['yxcvbnm', 146, 520, 71.3]].forEach(([row, x, y, d]) => [...row].forEach((k, n) => { K[k] = [x + n * d, y]; })); K[' '] = [395, 623];
  const { execFile } = await import('node:child_process');
  const thumb = words => new Promise((ok, no) => execFile('adb', ['shell', [...words].map(k => `input tap ${Math.round(K[k][0] * 2)} ${Math.round(K[k][1] * 2 + 1500)}`).join('; ')], e => (e ? no(e) : ok())));
  const low = (what, ...want) => say(what).then(t => { console.log('   ', want.map(w => `"${w.trim()}" ${t.toLowerCase().includes(w.trim()) ? 'whole' : 'NOT AS TYPED'}`).join(', ')); return t; });
  await c.ev(`(() => { window.comp = 0; window.during = 0; document.addEventListener('compositionupdate', () => comp++, true); const r = recv; window.recv = s => { if (document.querySelector('.ed-page') && window.busy) during++; r(s); }; document.addEventListener('compositionstart', () => { busy = true; }, true); document.addEventListener('compositionend', () => { busy = false; }, true); })()`);
  await at('First', 'Last'); await sleep(900);
  await Promise.all([thumb(' hello from my phone '), pc.keyboard.type(' Meanwhile the PC types on and on here', { delay: 90 })]); await low('different paragraphs', 'hello from my phone', 'meanwhile the pc types on and on here');
  await at('First', 'First'); await pc.keyboard.press('Home'); await Promise.all([thumb('and some more '), pc.keyboard.type('Start of the line. ', { delay: 110 })]); await low('same line', 'and some more', 'start of the line. ');
  await at('milk', 'bread'); await Promise.all([thumb(' chocolate '), pc.keyboard.type(' and butter', { delay: 120 })]); console.log(await low('one list', 'chocolate', 'and butter'));
  console.log('letters composed', await c.ev('comp'), '| changes that arrived in the middle of a word', await c.ev('during'));
  const ms = (await c.ev('ms')).sort((x, y) => x - y); console.log('one change taken in on the phone: median', ms[ms.length >> 1].toFixed(1), 'ms, worst', ms.at(-1).toFixed(1), 'of', ms.length);
  writeFileSync('phone3.jpg', Buffer.from((await c.send('Page.captureScreenshot', { format: 'jpeg', quality: 60 })).data, 'base64'));
  for (const n of [1200, 2400]) { await c.ev(`(() => { window.relay = () => {}; ms.length = 0; start(null, 5); })()`); }
  console.log('long files:', await c.ev(`(async () => { const out = []; for (const n of [1200, 2400]) { let src = Array.from({ length: n }, (_, i) => 'Paragraph ' + i + ' with some *ordinary* words in it, and **more** of them after that.').join('\\n\\n') + '\\n'; const t = longFile(src); out.push((src.length >> 10) + ' KB: read again ' + t.read + ' ms, whole ' + t.whole + ' ms'); } return out.join('; '); })()`));
} finally { await br.close(); await c.send('Page.navigate', { url: 'https://app/' }); await sleep(500); c.close(); }
process.exit(0);

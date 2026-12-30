// Why two computers cannot join directly: does each network keep one outside port for everybody (joinable),
// or give a new one for each address it talks to (needs a relay when the other side is strict too)?
import { createRequire } from 'node:module';
import { resolve4, resolve6 } from 'node:dns/promises';
import { connect, sleep } from 'file:///J:/Projekti/mbrd/research/phone-harness/cdp2.mjs';
const { chromium } = createRequire('J:/Projekti/mbrd/desktop/package.json')('playwright');
setTimeout(() => { console.log('gave up after 60 s'); process.exit(1); }, 60000);
const v4 = await resolve4('stun.cloudflare.com'), v6 = await resolve6('stun.cloudflare.com').catch(() => []);
console.log('Cloudflare answers on', v4.length, 'IPv4 and', v6.length, 'IPv6 addresses');
const urls = [...v4.flatMap(a => [`stun:${a}:3478`, `stun:${a}:53`]), ...v6.slice(0, 1).map(a => `stun:[${a}]:3478`)];
const c = await connect(9333), br = await chromium.launch({ channel: 'msedge' });
const make = `(() => { const p = window.p = new RTCPeerConnection({ iceServers: ${JSON.stringify(urls.map(u => ({ urls: u })))} }); window.states = []; p.oniceconnectionstatechange = () => states.push(p.iceConnectionState);
  const ready = async () => { const t = Date.now(); while (p.iceGatheringState !== 'complete' && Date.now() - t < 6000) await new Promise(r => setTimeout(r, 50)); return JSON.stringify(p.localDescription); };
  window.offer = async () => { p.createDataChannel('b'); await p.setLocalDescription(); return ready(); }; window.answer = async o => { await p.setRemoteDescription(JSON.parse(o)); await p.setLocalDescription(); return ready(); }; window.accept = a => p.setRemoteDescription(JSON.parse(a));
  window.count = async () => { const s = [...(await p.getStats()).values()].filter(x => x.type === 'candidate-pair'); return 'checks sent ' + s.reduce((n, x) => n + (x.requestsSent ?? 0), 0) + ', checks that arrived ' + s.reduce((n, x) => n + (x.requestsReceived ?? 0), 0) + ', answers ' + s.reduce((n, x) => n + (x.responsesReceived ?? 0), 0); }; })();1`;
// Addresses stay in here; only how many there are is printed.
const tell = (who, sdp) => { const s = [...sdp.matchAll(/ (\S+) (\d+) typ (\w+)/g)], out = s.filter(m => m[3] === 'srflx'), four = out.filter(m => !m[1].includes(':')); console.log(who + ':', 'outside IPv4 addresses', new Set(four.map(m => m[1])).size, '| outside ports', new Set(four.map(m => m[2])).size, '| outside IPv6', out.length - four.length, '| own', s.filter(m => m[3] === 'host').length); };
try {
  const pc = await br.newPage(); await pc.setContent('<body></body>');
  for (const first of ['PC', 'phone']) {
    await pc.evaluate(make); await c.ev(make); const P = f => (first === 'PC' ? pc.evaluate(f) : c.ev(f)), Q = f => (first === 'PC' ? c.ev(f) : pc.evaluate(f));
    const o = await P('offer()'), a = await Q(`answer(${JSON.stringify(o)})`); await P(`accept(${JSON.stringify(a)})`);
    if (first === 'PC') { tell('PC', o); tell('phone', a); }
    for (let i = 0; i < 36; i++) { await sleep(400); if (/connected|completed|failed/.test(await pc.evaluate('p.iceConnectionState'))) break; }
    console.log(first, 'calls first:', await pc.evaluate('p.iceConnectionState'), '| PC', await pc.evaluate('count()'), '| phone', await c.ev('count()'));
    await pc.evaluate('p.close()'); await c.ev('p.close()');
  }
} catch (e) { console.log('STOPPED:', e.message.slice(0, 300)); } finally { await br.close(); c.close(); }
process.exit(0);

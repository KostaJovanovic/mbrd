// Does it matter who knocks first? Many separate connections at once: both together, the PC 1.5 s early, the phone 1.5 s early.
// Each side is told the other's addresses at a chosen moment, which is when it starts knocking.
import { createRequire } from 'node:module';
import { connect, sleep } from 'file:///J:/Projekti/mbrd/research/phone-harness/cdp2.mjs';
const { chromium } = createRequire('J:/Projekti/mbrd/desktop/package.json')('playwright');
setTimeout(() => { console.log('gave up after 75 s'); process.exit(1); }, 75000);
const c = await connect(9333), br = await chromium.launch({ channel: 'msedge' }), EACH = 5, ORDERS = ['together', 'PC first', 'phone first'];
const make = `(() => { window.all = {}; const wait = ms => new Promise(r => setTimeout(r, ms));
  // Two servers at two addresses: a second outside port means a new one for each address.
  const mk = id => { const p = new RTCPeerConnection({ iceServers: [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.sipgate.net:3478'] }] }), o = all[id] = { p, cands: [] }; p.onicecandidate = e => { if (e.candidate?.candidate) o.cands.push(e.candidate.toJSON()); }; return o; };
  window.offer = async id => { const { p } = mk(id); p.createDataChannel('b'); await p.setLocalDescription(); return p.localDescription.sdp.replace(/a=candidate.*\\r\\n/g, ''); };
  window.answer = async (id, sdp) => { const { p } = mk(id); await p.setRemoteDescription({ type: 'offer', sdp }); await p.setLocalDescription(); return p.localDescription.sdp.replace(/a=candidate.*\\r\\n/g, ''); };
  window.accept = (id, sdp) => all[id].p.setRemoteDescription({ type: 'answer', sdp });
  window.cands = () => Object.fromEntries(Object.entries(all).map(([k, o]) => [k, o.cands]));
  window.knock = (id, list, late) => { const o = all[id]; setTimeout(() => { o.t = performance.now(); o.p.addEventListener('iceconnectionstatechange', () => { if (!o.ms && /connected|completed/.test(o.p.iceConnectionState)) o.ms = performance.now() - o.t; }); for (const k of list) o.p.addIceCandidate(k).catch(() => {}); }, late); };
  window.end = async () => { const out = {}; for (const [k, o] of Object.entries(all)) { const s = [...(await o.p.getStats()).values()], w = s.find(x => x.type === 'candidate-pair' && x.nominated && x.state === 'succeeded'), t = i => s.find(x => x.id === i)?.candidateType; out[k] = { ms: o.ms, way: w ? t(w.localCandidateId) + ' to ' + t(w.remoteCandidateId) : null, came: s.filter(x => x.type === 'candidate-pair').reduce((n, x) => n + (x.requestsReceived ?? 0), 0) }; o.p.close(); } return out; };
})();1`;
try {
  const page = await br.newPage(); await page.setContent('<body></body>'); await page.evaluate(make); await c.ev(make); const pc = e => page.evaluate(e), ph = e => c.ev(e), J = JSON.stringify;
  const ids = ORDERS.flatMap((o, k) => Array.from({ length: EACH }, (_, n) => ({ id: k + '-' + n, k, caller: n % 2 ? 'phone' : 'PC' })));
  await Promise.all(ids.map(async ({ id, caller }) => { const [A, B] = caller === 'PC' ? [pc, ph] : [ph, pc]; const o = await A(`offer(${J(id)})`), a = await B(`answer(${J(id)}, ${J(o)})`); await A(`accept(${J(id)}, ${J(a)})`); }));
  await sleep(5000); const P = await pc('cands()'), H = await ph('cands()');
  const ports = all => Object.values(all).map(l => new Set(l.filter(k => / srflx/.test(k.candidate) && !k.candidate.split(' ')[4].includes(':')).map(k => k.candidate.split(' ')[5])).size).join(' ');
  console.log('outside ports for each connection: PC', ports(P), '| phone', ports(H));
  await Promise.all([pc(`(() => { const L = ${J(H)}; for (const [k, l] of Object.entries(L)) knock(k, l, k[0] === '2' ? 1500 : 0); })()`), ph(`(() => { const L = ${J(P)}; for (const [k, l] of Object.entries(L)) knock(k, l, k[0] === '1' ? 1500 : 0); })()`)]);
  await sleep(16000); const [x, y] = await Promise.all([pc('end()'), ph('end()')]);
  ORDERS.forEach((name, k) => { const mine = ids.filter(i => i.k === k), ok = mine.filter(i => x[i.id].way && y[i.id].way); console.log(name + ':', ok.length, 'of', mine.length, 'joined |', mine.map(i => `${i.caller} calls: ${x[i.id].way ? x[i.id].way + ' ' + Math.round(x[i.id].ms ?? -1) + ' ms' : 'no'} (knocks that arrived: PC ${x[i.id].came}, phone ${y[i.id].came})`).join('; ')); });
} catch (e) { console.log('STOPPED:', e.message.slice(0, 300)); } finally { await br.close(); c.close(); }
process.exit(0);

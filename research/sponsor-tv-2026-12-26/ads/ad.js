// Shared by the five ads: easing, and playing an ad live when it is opened in a
// browser. film.mjs calls draw(t) itself, one frame at a time.
const at = (t, a, b) => Math.min(1, Math.max(0, (t - a) / (b - a)));
const out = x => 1 - (1 - x) ** 3;
const inOut = x => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
const back = x => 1 + 2.7 * (x - 1) ** 3 + 1.7 * (x - 1) ** 2;
const mix = (a, b, x) => a + (b - a) * x;
/** The same "random" number every time for the same n. */
const rnd = n => { const x = Math.sin(n * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };
const $ = s => document.querySelector(s);
const show = (s, on) => { $(s).style.visibility = on ? 'visible' : 'hidden'; };
const make = (parent, tag, cls = '', html = '') => { const e = document.createElement(tag); e.className = cls; e.innerHTML = html; parent.append(e); return e; };
const picture = src => new Promise(ok => { const i = new Image(); i.onload = () => ok(i); i.src = src; });
addEventListener('load', async () => {
  await window.ready; await Promise.all([...document.fonts].map(f => f.load())); window.loaded = true;
  if (!location.hash) requestAnimationFrame(function f(ms) { draw(ms / 1000 % DUR); requestAnimationFrame(f); });
});

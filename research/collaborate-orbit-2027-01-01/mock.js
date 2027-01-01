// The mock-ups of the one button, the orbiting pop-up and the chat sidebar. Plain
// script, drawn with the app's own tokens: draw.mjs puts it in the real app for the
// pictures, and in live.html to see it move. Nothing here is part of the app.
/* eslint-disable */
window.orbitMock = (() => {
  const PEOPLE = [['Kosta', '#1f7a5c'], ['Ana', '#8b4fc4'], ['Milo', '#2a6fb5'], ['Robin', '#b23a6f'], ['Kim', '#b8501c'], ['Noa', '#0f7886'], ['Sam', '#9a3b32'], ['Iva', '#6d7418']];
  const FLOWER = { '#1f7a5c': 'green-6-2', '#8b4fc4': 'pink-6-3', '#b8501c': 'orange-7-2', '#2a6fb5': 'blue-3-2', '#b23a6f': 'pink-1-2', '#6d7418': 'green-7-0', '#0f7886': 'green-6-1', '#9a3b32': 'red-5-2' };
  const STONE = { '#1f7a5c': 'green-5-7', '#8b4fc4': 'purple-3-0', '#b8501c': 'yellow-4-7', '#2a6fb5': 'blue-2-3', '#b23a6f': 'pink-4-5', '#6d7418': 'green-5-4', '#0f7886': 'green-5-0', '#9a3b32': 'red-4-0' };
  const src = n => (window.ORBIT_IMG ? window.ORBIT_IMG[n] : `assets/img/wallpaper/${n}.avif`);
  const W = 424, H = 326, CX = W / 2, CY = H / 2 - 2;
  const el = (tag, cls, html = '') => { const n = document.createElement(tag); n.className = cls; n.innerHTML = html; return n; };
  const ico = n => `<svg class="ico" aria-hidden="true"><use href="${window.ORBIT_IMG ? '' : 'assets/icons.svg'}#i-${n}"/></svg>`;

  /** Where somebody is: x and y from the middle, how big, and in front of the card or behind. */
  const at = {
    orbit: (i, n, t) => { const a = i / n * Math.PI * 2 + t * 0.12 - 1.2; return [Math.cos(a) * 128, Math.sin(a) * 120, 1, 2]; },
    garden: (i, n, t) => { const a = i / n * Math.PI * 2 + t * 0.1 - 1.2, r = 1 + Math.sin(t * 0.7 + i * 2) * 0.02; return [Math.cos(a) * 156 * r, Math.sin(a) * 116 * r, n > 6 ? 0.84 : 1, 2]; },
    planets: (i, n, t) => {
      // Two tilted rings, one way round and evenly apart. With eight people some still pass behind others.
      const two = n > 3, ring = two ? i % 2 : 0, a = i / n * Math.PI * 2 + t * 0.22 + 0.5, lean = ring ? 0.32 : -0.3;
      const x = Math.cos(a) * 168, y = Math.sin(a) * (two ? 96 : 84), z = Math.sin(a);
      return [x * Math.cos(lean) - y * Math.sin(lean), x * Math.sin(lean) + y * Math.cos(lean), 0.9 + z * 0.24, z > 0 ? 4 : 1];
    },
    // The one picked on 2027-01-01: letters on three rings, everybody at their own speed, some
    // the other way round. They pass in front of and behind each other and the card.
    letters: (i, n, t) => {
      // 2.4 is the golden angle: however many they are, they start spread out.
      const [rx, ry, lean] = RINGS[i % 3], a = 0.5 + i * 2.4 + t * SPEED[i], by = SMALL ? 0.1 : 0.2;
      const x = Math.cos(a) * rx, y = Math.sin(a) * ry, z = Math.sin(a);
      return [x * Math.cos(lean) - y * Math.sin(lean), x * Math.sin(lean) + y * Math.cos(lean), 1.06 - by + z * by, Math.round(z * 10) + (z > 0 ? 21 : 10)];
    },
  };
  /** A phone has a narrower stage with everybody at full size, and less of a difference between near and far. */
  const SMALL = matchMedia('(max-width: 480px)').matches, LW = SMALL ? 336 : W, LX = LW / 2;
  /** Half the width, half the height, the lean. Then where they go when spread out. */
  const RINGS = SMALL ? [[138, 92, -0.38], [134, 98, 0.34], [136, 84, -0.04]] : [[178, 88, -0.38], [174, 94, 0.34], [180, 80, -0.04]];
  const EVEN = [SMALL ? 133 : 168, 124];
  const SPEED = [0.17, -0.22, 0.28, 0.12, -0.15, 0.2, 0.24, -0.3];
  const rings = {
    orbit: () => `<ellipse cx="${CX}" cy="${CY}" rx="128" ry="120"/>`,
    garden: () => '',
    planets: n => (n > 3 ? [-0.3, 0.32] : [-0.3]).map(l => `<ellipse cx="${CX}" cy="${CY}" rx="168" ry="${n > 3 ? 96 : 84}" transform="rotate(${l * 57.3} ${CX} ${CY})"/>`).join(''),
    letters: n => `<g>${RINGS.slice(0, n).map(([rx, ry, l]) => `<ellipse cx="${LX}" cy="${CY}" rx="${rx}" ry="${ry}" transform="rotate(${l * 57.3} ${LX} ${CY})"/>`).join('')}</g><ellipse class="om-even" cx="${LX}" cy="${CY}" rx="${EVEN[0]}" ry="${EVEN[1]}"/>`,
  };

  const WAITING = ['Jo', 'Lena', 'Tomas', 'Mia', 'Petar', 'Sofia', 'Ben', 'Yuki', 'Omar', 'Clara', 'Luka', 'Nina'];
  /** Who waits to be let in: one is a line by itself, more are a short list that scrolls. */
  function queue(many) {
    const row = name => `<div class="om-door"><i>${name[0]}</i><span>${name}${many > 1 ? '' : ' wants to join'}</span><button>Deny</button><button class="is-go">Allow</button></div>`;
    return many > 1 ? el('div', 'om-queue', `<p>Waiting to join <b>${many}</b></p><div>${WAITING.slice(0, many).map(row).join('')}</div>`) : el('div', '', row('Jo'));
  }
  /** The same with the pop-up closed: today's card under the button. */
  const card = many => { const box = el('div', 'om-box om-wait'); box.append(queue(many)); return box; };

  function popup({ kind = 'orbit', n = 5, title = 'Pressed flowers', waiting = true, hosting = true, picked = -1, chat = false } = {}) {
    const box = el('div', `om-box om-${kind}`), stage = el('div', 'om-stage');
    box.innerHTML = `<header><h2>Collaborate</h2><button class="om-x" aria-label="Close">${ico('close')}</button></header>`;
    stage.innerHTML = `<svg class="om-rings" viewBox="0 0 ${kind === 'letters' ? LW : W} ${H}">${rings[kind](n)}</svg><div class="om-card"><b>${title}</b></div>`;
    const list = PEOPLE.slice(0, n).map(([who, color], i) => {
      const name = hosting ? who : 'You';
      const pic = kind === 'garden' ? FLOWER[color] : kind === 'planets' ? STONE[color] : '';
      const p = el('button', 'om-p', `${pic ? `<img src="${src(pic)}" alt="" draggable="false">` : ''}<i>${pic ? '' : name[0]}</i><span>${name}</span>`);
      p.style.setProperty('--live', color);
      const say = el('div', 'om-say', i ? `<button>Remove</button>` : 'Host');
      if (kind !== 'letters') p.append(say);
      if (i === picked) p.classList.add('is-picked');
      p.onclick = () => { const on = p.classList.contains('is-picked'); list.forEach(q => q.classList.remove('is-picked')); p.classList.toggle('is-picked', !on); };
      stage.append(p);
      return p;
    });
    box.append(stage);
    if (hosting) {
      if (waiting) box.append(queue(+waiting));
      box.append(el('button', 'om-code', `<small>Code</small><b>K7QM-4TXB</b>${ico('duplicate')}`));
      const tiles = el('div', 'om-tiles');
      tiles.innerHTML = [['pen', 'Link to edit'], ['eye', 'Link to look'], ['reload', 'New link'], ['chat', 'Chat']].map(([i, w]) => `<button${w === 'Chat' ? ` class="om-chat" aria-pressed="${chat}"` : ''}>${ico(i)}${w}</button>`).join('');
      const c = tiles.querySelector('.om-chat'); c.onclick = () => c.setAttribute('aria-pressed', String(c.getAttribute('aria-pressed') !== 'true'));
      box.append(tiles, el('button', 'om-stop', `${ico('power')}Stop hosting`));
    } else {
      const two = el('div', 'om-tiles is-two', `<button>${ico('people')}Host this board</button><button>${ico('keyboard')}Join with a code</button>`);
      box.append(two);
    }
    let t = 0, last = 0, held = false;
    const place = () => list.forEach((p, i) => {
      const [x, y, s, z] = at[kind](i, n, t);
      p.style.transform = `translate(${CX + x}px, ${CY + y}px) translate(-50%, -50%) scale(${s})`;
      p.style.zIndex = p.classList.contains('is-picked') ? 40 : z;
      const img = p.querySelector('img'); if (img) img.style.rotate = `${t * (kind === 'garden' ? 5 : 9) * (i % 2 ? -1 : 1) + i * 50}deg`;
    });
    stage.onpointerenter = () => { held = true; }; stage.onpointerleave = () => { held = false; };
    if (kind === 'letters') return letters(box, stage, list, n, hosting);
    const frame = now => {
      if (!box.isConnected && last) return;
      if (!held && last && !matchMedia('(prefers-reduced-motion: reduce)').matches && !list.some(p => p.classList.contains('is-picked'))) t += Math.min(50, now - last) / 1000;
      last = now; place(); requestAnimationFrame(frame);
    };
    place();
    /** For filming: as it is after so many seconds. */
    box.seek = seconds => { t = seconds; place(); };
    if (!window.ORBIT_STILL) requestAnimationFrame(frame);
    return box;
  }

  /** The picked one. Everybody has a clock of their own. Over the title card all of them glide to
   *  even places, and stay there until the pointer leaves the stage. Over a person only that one
   *  stops, and the small card with the two choices opens beside them. */
  function letters(box, stage, list, n, hosting) {
    const clock = list.map(() => 0), calm = list.map(() => 0), look = list.map((_, i) => i === 2), slot = list.map(() => [0, 0]);
    const who = el('div', 'om-who'), card = stage.querySelector('.om-card');
    let spread = false, mix = 0, on = -1, leaving = 0;
    stage.append(who);
    const here = () => list.map((_, i) => i).filter(i => stage.contains(list[i]));
    const mark = i => { list[i].querySelector('span').innerHTML = (look[i] ? ico('eye') : '') + (hosting ? PEOPLE[i][0] : 'You'); };
    const fill = () => {
      who.innerHTML = `<button></button><button>${ico('close')}Remove</button>`;
      const [role, kick] = who.children, now = on;
      const say = () => { role.innerHTML = look[now] ? `${ico('pen')}Make editor` : `${ico('eye')}Make viewer`; };
      say();
      role.onclick = () => { look[now] = !look[now]; mark(now); say(); };
      kick.onclick = () => { list[now].remove(); pick(-1); if (spread) even(); };
    };
    const pick = i => { leaving = 0; if (i === on) return; on = i; who.classList.toggle('is-on', i > 0); stage.classList.toggle('has-on', i >= 0); list.forEach((p, j) => p.classList.toggle('is-on', j === i)); if (i > 0) fill(); };
    // In the order they are round the card now, turned to where that moves them the least.
    const even = () => {
      const all = here().map(i => { const [x, y] = at.letters(i, n, clock[i]); return [i, Math.atan2(y / EVEN[1], x / EVEN[0])]; }).sort((a, b) => a[1] - b[1]);
      const gap = Math.PI * 2 / all.length, off = all.map(([, a], k) => a - k * gap);
      const turn = Math.atan2(off.reduce((s, a) => s + Math.sin(a), 0), off.reduce((s, a) => s + Math.cos(a), 0));
      all.forEach(([i], k) => { slot[i] = [Math.cos(turn + k * gap) * EVEN[0], Math.sin(turn + k * gap) * EVEN[1]]; });
    };
    const open = is => { if (is && !spread) even(); spread = is; };
    const place = () => {
      for (const i of here()) {
        const [x, y, s, z] = at.letters(i, n, clock[i]), m = mix, c = Math.max(m, calm[i]);
        const px = LX + x + (slot[i][0] - x) * m, py = CY + y + (slot[i][1] - y) * m;
        list[i].style.transform = `translate(${px}px, ${py}px) translate(-50%, -50%) scale(${s + (1 - s) * c})`;
        list[i].style.zIndex = i === on ? 45 : spread ? 30 : z;
        if (i === on) {
          // From them towards the middle, only as far as clears them: over the title card, where nobody is when spread out.
          const w = who.offsetWidth, h = who.offsetHeight, dx = px - LX, dy = py - CY, k = (1 - Math.min((w / 2 + 34) / Math.abs(dx), (h / 2 + 37) / Math.abs(dy))) * (SMALL ? 1 - mix : 1); // A phone's ring has room for it only in the very middle.
          who.style.transform = `translate(${Math.max(0, Math.min(LW - w, LX + dx * k - w / 2))}px, ${Math.max(0, Math.min(H - h, CY + dy * k - h / 2))}px)`;
        }
      }
      stage.style.setProperty('--even', mix);
    };
    box.step = dt => {
      const still = matchMedia('(prefers-reduced-motion: reduce)').matches, near = still ? 1 : 1 - Math.exp(-dt / 0.14);
      for (const i of here()) {
        if (!spread && i !== on && !still) clock[i] += dt;
        calm[i] += ((i === on) - calm[i]) * near;
      }
      mix += (spread - mix) * near;
      if (leaving && (leaving -= dt) <= 0) pick(-1);
      place();
    };
    box.seek = seconds => { clock.fill(seconds); place(); };
    /** For the pictures: spread out, or with somebody's card open. */
    box.show = (is, i = -1) => { open(is); pick(i); mix = +is; if (i >= 0) calm[i] = 1; place(); };
    const mouse = e => e.pointerType === 'mouse';
    card.onpointerenter = e => { if (mouse(e)) open(true); };
    stage.onpointerenter = null;
    stage.onpointerleave = e => { if (mouse(e)) { open(false); leaving = 0.2; } };
    stage.onclick = e => { if (mouse(e)) return; if (card.contains(e.target)) { open(!spread); pick(-1); } else if (e.target === stage) pick(-1); };
    list.forEach((p, i) => {
      p.onpointerenter = e => { if (mouse(e)) pick(i); };
      p.onpointerleave = e => { if (mouse(e)) leaving = 0.2; };
      p.onclick = e => { if (!mouse(e)) pick(on === i ? -1 : i); };
      mark(i);
    });
    who.onpointerenter = () => { leaving = 0; };
    who.onpointerleave = e => { if (mouse(e)) leaving = 0.2; };
    let last = 0;
    const frame = now => { if (!box.isConnected && last) return; box.step(last ? Math.min(50, now - last) / 1000 : 0); last = now; requestAnimationFrame(frame); };
    place();
    if (!window.ORBIT_STILL) requestAnimationFrame(frame);
    return box;
  }

  const button = (n, dot) => el('button', 'om-btn', `${ico('people')}<b>${n}</b>${dot ? '<i></i>' : ''}`);

  function chat() {
    const say = [['Ana', '#8b4fc4', '14:02', 'Is the blue sofa still in?'], ['Kosta', '#1f7a5c', '14:02', 'Yes, by the window'], ['Milo', '#2a6fb5', '14:05', 'I put three lamps under it, pick one'], ['Ana', '#8b4fc4', '14:06', 'The paper one!'], ['Robin', '#b23a6f', '14:08', 'Same. Adding the rug now']];
    return el('aside', 'om-side', `<header><div class="om-two"><h2>Chat</h2><h2>Comments</h2></div><button class="om-x" aria-label="Close">${ico('close')}</button></header>
      <ul>${say.map(([w, c, at, s]) => `<li style="--live:${c}"><i>${w[0]}</i><div><b>${w}</b> <time>${at}</time><p>${s}</p></div></li>`).join('')}</ul>
      <div class="om-field"><span>Message</span><button aria-label="Send">${ico('arrow-up')}</button></div>`);
  }
  return { popup, button, chat, card };
})();

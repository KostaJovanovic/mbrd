// What moves on /patch and /privacy: the jump list and the flowers.
// The flowers and the paper lie behind the page. The flowers scroll slower than
// the page and the paper under them slower still. They lie in rows down the whole
// page, and a row holds its flowers only while it is near the window. The rows
// come from tools/gen-patch-page.mjs, in the page's <template>.
// Not bundled: this is the file the page loads.

/** Goes to a place on the page, opening every fold it is in. */
function goTo(hash) {
  const place = hash.length > 1 && document.getElementById(hash.slice(1));
  if (!place) return;
  for (let el = place; el; el = el.parentElement) if (el.localName === 'details') el.open = true;
  place.scrollIntoView();
  place.querySelector(':scope > summary')?.focus({ preventScroll: true });
}
goTo(location.hash);
addEventListener('hashchange', () => goTo(location.hash));

// On a phone the list hangs from its button, and any press puts it away.
const opener = document.querySelector('.pn-opener');
const listOpen = () => opener?.getAttribute('aria-expanded') === 'true';
document.addEventListener('click', e => {
  opener?.setAttribute('aria-expanded', String(opener.contains(e.target) && !listOpen()));
  const link = e.target.closest('a[href^="#"]');
  if (!link || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
  // Replaced, not added: over the board, Back has one entry to undo (ui/site-page.ts).
  e.preventDefault();
  history.replaceState(null, '', link.hash);
  goTo(link.hash);
});
// Before the board hears it, or Escape would close the page with the list.
addEventListener('keydown', e => {
  if (e.key !== 'Escape' || !listOpen()) return;
  e.stopPropagation();
  opener.setAttribute('aria-expanded', 'false');
  opener.focus();
}, true);

const ground = document.querySelector('.pn-drift');
const strewn = [...document.querySelector('.pn-flowers template').content.children];
const EACH = 60;   // ms from one flower coming in to the next
const OVER = 100;  // px a flower may reach from its middle

const narrow = matchMedia('(max-width: 900px)');   // patch.css: one column, so .pn is the card

/** Leaves out the flowers the card covers however far the page is scrolled. */
function thin(row) {
  const svg = row.firstElementChild;
  if (!svg) return;
  const card = document.querySelector(narrow.matches ? '.pn' : '.pn-body').getBoundingClientRect();
  const left = card.left + scrollX, top = card.top + scrollY;
  const scale = row.offsetWidth / svg.viewBox.baseVal.width;
  // How far down the page the slower scroll carries a flower by the end.
  const drift = (ground.offsetHeight - innerHeight) * parseFloat(getComputedStyle(ground).getPropertyValue('--slower'));
  for (const g of svg.children) {
    const [at, turn] = g.transform.baseVal;
    const w = g.firstElementChild.width.baseVal.value, h = g.firstElementChild.height.baseVal.value;
    const cos = Math.abs(Math.cos(turn.angle * Math.PI / 180)), sin = Math.abs(Math.sin(turn.angle * Math.PI / 180));
    const halfW = (w * cos + h * sin) / 2 * scale, halfH = (w * sin + h * cos) / 2 * scale;
    const x = row.offsetLeft + at.matrix.e * scale, y = row.offsetTop + at.matrix.f * scale;
    const covered = x - halfW >= left && x + halfW <= left + card.width
      && y - halfH >= top && y + halfH + drift <= top + card.height;
    g.style.display = covered ? 'none' : '';
  }
}

let first = true;
const near = new IntersectionObserver(rows => {
  for (const { target, isIntersecting } of rows) {
    if (isIntersecting) {
      target.append(strewn[target.dataset.n % strewn.length].cloneNode(true));
      thin(target);
    } else target.replaceChildren();
  }
  if (!first) return;
  first = false;
  // One by one, and only those on screen take a turn. A row reached later is filled before it is seen.
  const seen = [...ground.querySelectorAll('g')].filter(g => {
    if (g.style.display) return false;
    // Its middle, not its box: Chrome counts the whole picture each flower is cut from.
    const { e: x, f: y } = g.getScreenCTM();
    return x > -OVER && x < innerWidth + OVER && y > -OVER && y < innerHeight + OVER;
  });
  for (let i = 0; seen.length; i++) {
    const [g] = seen.splice(Math.floor(Math.random() * seen.length), 1);
    g.style.animationDelay = `${i * EACH}ms`;
    g.classList.add('pn-coming');
  }
}, { rootMargin: '400px 0px' });

/** As many rows as the page is long: a drop-down opened or a window resized changes that. */
function lay() {
  const rows = ground.getElementsByTagName('div');
  do {
    const row = document.createElement('div');
    row.dataset.n = rows.length;
    ground.append(row);
    near.observe(row);
  } while (rows.length * rows[0].offsetHeight < ground.offsetHeight);
  while ((rows.length - 1) * rows[0].offsetHeight >= ground.offsetHeight) {
    near.unobserve(rows[rows.length - 1]);
    rows[rows.length - 1].remove();
  }
  for (const row of rows) thin(row);
}

// What the scroll() timeline in patch.css does where there is one.
if (!CSS.supports('animation-timeline: scroll()')) {
  const drift = () => {
    for (const el of document.querySelectorAll('.pn-grain, .pn-drift')) {
      el.style.transform = `translateY(calc(${scrollY}px * var(--slower)))`;
    }
  };
  addEventListener('scroll', drift, { passive: true });
  drift();
}

// Nothing before the picture is ready, or they would all burst in at once. A
// browser that cannot read it keeps the bare paper.
const sheet = new Image();
sheet.src = strewn[0].querySelector('image').getAttribute('href');
sheet.decode().then(() => new ResizeObserver(lay).observe(ground), () => {});

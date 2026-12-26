// The flowers and the paper behind /patch. The flowers scroll a little slower than
// the page and the paper under them slower still. They lie in rows down the whole
// page, and a row holds its flowers only while it is near the window. The rows
// come from tools/gen-patch-page.mjs, in the page's <template>.
// Not bundled: this is the file the page loads.

const ground = document.querySelector('.pn-drift');
const strewn = [...document.querySelector('.pn-flowers template').content.children];
const EACH = 60;   // ms from one flower coming in to the next
const OVER = 100;  // px a flower may reach from its middle

let first = true;
const near = new IntersectionObserver(rows => {
  for (const { target, isIntersecting } of rows) {
    if (isIntersecting) target.append(strewn[target.dataset.n % strewn.length].cloneNode(true));
    else target.replaceChildren();
  }
  if (!first) return;
  first = false;
  // One by one, and only those on screen take a turn. A row reached later is filled before it is seen.
  const seen = [...ground.querySelectorAll('g')].filter(g => {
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

// The game hidden between two of the TV's stations (ui/tv-play.ts): bat and
// ball against the set. Only the rules, in the screen's own units; no DOM.

export const COURT = { w: 344, h: 258 };
export const BAT = { w: 6, h: 46, inset: 20 };
export const BALL = 8;
const WIN = 9, SERVE = 165, FASTEST = 380, ITS_SPEED = 118;

/** `you` and `it` are the middles of the bats. `wait` is seconds until play. */
export type Game = {
  x: number, y: number, vx: number, vy: number,
  you: number, it: number, score: { you: number, it: number }, wait: number,
};

export function newGame(): Game {
  const g: Game = { x: 0, y: 0, vx: 0, vy: 0, you: COURT.h / 2, it: COURT.h / 2, score: { you: 0, it: 0 }, wait: 0 };
  serve(g, 1);
  return g;
}

/** From the middle, towards you (1) or it (-1). */
function serve(g: Game, way: number): void {
  Object.assign(g, { x: COURT.w / 2, y: COURT.h / 2, vx: way * SERVE, vy: (Math.random() - 0.5) * 160, wait: 1 });
}

/** Whether somebody has won, and the score is up until the next game. */
export const isWon = (g: Game) => Math.max(g.score.you, g.score.it) >= WIN;

export function moveBat(g: Game, to: number): void {
  g.you = Math.min(COURT.h - BAT.h / 2, Math.max(BAT.h / 2, to));
}

/** The game, `dt` seconds on. */
export function play(g: Game, dt: number): void {
  if (g.wait > 0) {
    g.wait -= dt;
    if (g.wait <= 0 && isWon(g)) { g.score = { you: 0, it: 0 }; serve(g, 1); }
    return;
  }
  const from = g.x, r = BALL / 2;
  g.x += g.vx * dt;
  g.y += g.vy * dt;
  if (g.y < r) { g.y = 2 * r - g.y; g.vy = Math.abs(g.vy); }
  if (g.y > COURT.h - r) { g.y = 2 * (COURT.h - r) - g.y; g.vy = -Math.abs(g.vy); }

  // It follows the ball only as it comes, and slower than a fast one goes.
  const goal = g.vx < 0 ? g.y : COURT.h / 2, most = ITS_SPEED * dt;
  g.it += Math.min(most, Math.max(-most, goal - g.it));
  g.it = Math.min(COURT.h - BAT.h / 2, Math.max(BAT.h / 2, g.it));

  // A bat is met where its face is crossed, so a fast ball cannot step over it.
  const right = g.vx > 0, bat = right ? g.you : g.it;
  const face = right ? COURT.w - BAT.inset - BAT.w - r : BAT.inset + BAT.w + r;
  const crossed = right ? from <= face && g.x > face : from >= face && g.x < face;
  const off = (g.y - bat) / (BAT.h / 2 + r);
  if (crossed && Math.abs(off) <= 1) {
    const speed = Math.min(FASTEST, Math.abs(g.vx) * 1.07);
    g.vx = right ? -speed : speed;
    g.vy = off * speed * 0.9;
    g.x = face;
  }
  if (g.x < -BALL || g.x > COURT.w + BALL) {
    const you = g.x < 0;
    g.score[you ? 'you' : 'it']++;
    serve(g, you ? -1 : 1);
    if (isWon(g)) g.wait = 4;
  }
}

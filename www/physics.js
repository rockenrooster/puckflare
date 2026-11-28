// Puckflare table physics. Logical units, portrait table: player 0 defends the bottom goal, player 1 the top.
export const W = 540, H = 960;
export const PUCK_R = 24, MALLET_R = 40, GOAL_W = 200;
export const STEP = 1 / 240;                 // fixed sub-step, small enough that nothing tunnels
const DAMP = 0.25;                           // fraction of puck speed lost per second
const WALL_E = 0.9, HIT_E = 0.85;            // bounciness off walls and off mallets
const MAX_PUCK = 2600, MAX_MALLET = 8000;    // units per second; the mallet keeps up with a fast flick
const GL = (W - GOAL_W) / 2, GR = (W + GOAL_W) / 2;

export function newGame() {
  const mallet = (y) => ({ x: W / 2, y, vx: 0, vy: 0, tx: W / 2, ty: y });
  return { puck: { x: W / 2, y: H / 2, vx: 0, vy: 0 }, mallets: [mallet(H - 150), mallet(150)], score: [0, 0] };
}

// The puck rests on the side of the player who receives it (the one who just conceded).
export function serve(g, receiver) {
  Object.assign(g.puck, { x: W / 2, y: receiver ? H / 2 - 160 : H / 2 + 160, vx: 0, vy: 0 });
}

export function clampMallet(i, x, y) {
  const r = MALLET_R;
  x = Math.min(W - r, Math.max(r, x));
  y = i ? Math.min(H / 2 - r, Math.max(r, y)) : Math.min(H - r, Math.max(H / 2 + r, y));
  return [x, y];
}

// Mallets glide toward their fingers, at a capped speed.
export function moveMallets(g) {
  const dt = STEP;
  g.mallets.forEach((m, i) => {
    const [tx, ty] = clampMallet(i, m.tx, m.ty);
    let dx = tx - m.x, dy = ty - m.y;
    const d = Math.hypot(dx, dy), max = MAX_MALLET * dt;
    if (d > max) { dx *= max / d; dy *= max / d; }
    m.x += dx; m.y += dy; m.vx = dx / dt; m.vy = dy / dt;
  });
}

// One sub-step. Pushes {t:'hit'|'wall', x, y, s} into ev. Returns the scoring player (0 or 1), or -1.
export function step(g, ev) {
  const dt = STEP, p = g.puck;
  moveMallets(g);

  const k = Math.exp(-DAMP * dt);
  p.vx *= k; p.vy *= k;
  p.x += p.vx * dt; p.y += p.vy * dt;
  g.mallets.forEach((m, i) => collide(m, i, p, ev));
  walls(p, ev);
  g.mallets.forEach((m, i) => {           // a puck pinned against a wall pushes its mallet back
    const dx = m.x - p.x, dy = m.y - p.y, d = Math.hypot(dx, dy), min = PUCK_R + MALLET_R;
    if (d < min && d > 0) [m.x, m.y] = clampMallet(i, p.x + dx / d * min, p.y + dy / d * min);
  });

  const s = Math.hypot(p.vx, p.vy);
  if (s > MAX_PUCK) { p.vx *= MAX_PUCK / s; p.vy *= MAX_PUCK / s; }
  if (p.y < 0) return 0;                  // only possible inside the goal mouth
  if (p.y > H) return 1;
  return -1;
}

function collide(m, i, p, ev) {
  const dx = p.x - m.x, dy = p.y - m.y, d = Math.hypot(dx, dy), min = PUCK_R + MALLET_R;
  if (d >= min) return;
  const nx = d ? dx / d : 0, ny = d ? dy / d : (i ? 1 : -1);
  p.x = m.x + nx * min; p.y = m.y + ny * min;
  const vn = (p.vx - m.vx) * nx + (p.vy - m.vy) * ny;
  if (vn >= 0) return;
  p.vx -= (1 + HIT_E) * vn * nx; p.vy -= (1 + HIT_E) * vn * ny;
  if (vn < -60) ev.push({ t: 'hit', who: i, x: p.x - nx * PUCK_R, y: p.y - ny * PUCK_R, s: -vn });
}

function bounce(ev, x, y, s) { if (s > 60) ev.push({ t: 'wall', x, y, s }); }

function walls(p, ev) {
  const r = PUCK_R;
  if (p.x < r) { p.x = r; if (p.vx < 0) { bounce(ev, 0, p.y, -p.vx); p.vx *= -WALL_E; } }
  if (p.x > W - r) { p.x = W - r; if (p.vx > 0) { bounce(ev, W, p.y, p.vx); p.vx *= -WALL_E; } }
  for (const flip of [false, true]) {     // both end walls, the bottom one mirrored onto the top
    let y = flip ? H - p.y : p.y, vy = flip ? -p.vy : p.vy;
    if (y >= r) continue;
    if (p.x <= GL || p.x >= GR) {         // solid wall beside the goal
      y = r;
      if (vy < 0) { bounce(ev, p.x, flip ? H : 0, -vy); vy *= -WALL_E; }
    } else {
      for (const px of [GL, GR]) {        // goal posts
        const dx = p.x - px, d = Math.hypot(dx, y);
        if (d >= r || d === 0) continue;
        const nx = dx / d, ny = y / d;
        p.x = px + nx * r; y = ny * r;
        const vn = p.vx * nx + vy * ny;
        if (vn < 0) { bounce(ev, px, flip ? H : 0, -vn); p.vx -= (1 + WALL_E) * vn * nx; vy -= (1 + WALL_E) * vn * ny; }
      }
    }
    p.y = flip ? H - y : y; p.vy = flip ? -vy : vy;
  }
}

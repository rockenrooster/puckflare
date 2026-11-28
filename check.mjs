// Physics self-check: node check.mjs
import assert from 'node:assert/strict';
import { W, H, PUCK_R, newGame, step, serve } from './www/physics.js';

const run = (g, n, each) => { for (let i = 0; i < n; i++) { const ev = [], s = step(g, ev); if (each(s, ev, i) === false) return s; } return -1; };

// 1. A mallet driven up through a resting puck sends it up the table.
{
  const g = newGame(); serve(g, 0);
  const m = g.mallets[0]; m.tx = W / 2; m.ty = H / 2 + 41;
  let hits = 0;
  run(g, 240, (s, ev) => { hits += ev.filter(e => e.t === 'hit').length; return hits === 0; });
  assert.ok(hits > 0, 'mallet should hit the puck');
  assert.ok(g.puck.vy < -300, `puck should fly up, vy=${g.puck.vy}`);
}

// 2. Straight down the middle is a goal for player 0; down the side wall is not.
{
  const g = newGame(); Object.assign(g.puck, { x: W / 2, y: H / 2, vx: 0, vy: -1500 });
  g.mallets[1].x = g.mallets[1].tx = 60;          // keeper out of the way
  assert.equal(run(g, 2000, s => s < 0), 0);
  const g2 = newGame(); Object.assign(g2.puck, { x: 30, y: H / 2, vx: 0, vy: -1500 });
  g2.mallets[1].x = g2.mallets[1].tx = W - 60;
  let bounced = false;
  assert.equal(run(g2, 150, (s, ev) => { bounced ||= ev.some(e => e.t === 'wall'); return s < 0; }), -1);
  assert.ok(bounced && g2.puck.vy > 0, 'side shot should bounce off the end wall');
}

// 3. Random thrashing: the puck never leaves the table except into a goal, and nothing goes NaN.
{
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let goals = 0;
  for (let game = 0; game < 40; game++) {
    const g = newGame();
    run(g, 20000, (s, ev, i) => {
      if (i % 30 === 0) for (const m of g.mallets) { m.tx = rnd() * W; m.ty = rnd() * H; }
      const p = g.puck;
      assert.ok(Number.isFinite(p.x + p.y + p.vx + p.vy), 'NaN puck');
      assert.ok(p.x >= PUCK_R - 1e-6 && p.x <= W - PUCK_R + 1e-6, `puck out sideways x=${p.x}`);
      if (s >= 0) { goals++; serve(g, 1 - s); }
    });
  }
  assert.ok(goals > 0, 'random play should score sometimes');
  console.log(`ok: physics checks pass (${goals} random goals)`);
}

// Puckflare: neon air hockey, one player per device. The host (player 0, cyan) runs the physics; the guest
// (player 1, magenta) sends its finger and draws the host's snapshots. Each device shows its own mallet at the bottom.
// Android app: devices on one Wi-Fi find each other (native Lan plugin). Web: the page's server pairs visitors.
import { W, H, PUCK_R, MALLET_R, GOAL_W, STEP, newGame, step, serve, moveMallets } from './physics.js';

const WIN = 7;
const COL = ['#2af6ff', '#ff3df0'];
const MID = '#a98bff';
const MARGIN = 16;                               // room round the table for the glow
const GL = (W - GOAL_W) / 2, GR = (W + GOAL_W) / 2, TAU = Math.PI * 2;
const SOUND_Y = H / 2 + 125;                     // the sound toggle on the menus

const cv = document.getElementById('c'), ctx = cv.getContext('2d', { alpha: false });   // desynchronized tore badly on phones
const table = document.createElement('canvas'), tctx = table.getContext('2d');
let dpr = 1, scale = 1, ox = 0, oy = 0;

let g = newGame(), mode = 'title', modeAt = 0, note = '';   // mode: title | wait | play | over
let role = 0, linked = false, finger = null, aimDirty = false, lastSend = 0, outbox = [];
let freeze = 0, winner = -1, lastHit = -1, puckOn = true;
let flash = 0, flashCol = COL[0], shake = 0, now = 0, acc = 0, last = performance.now();
const pop = [0, 0], trail = [], sparks = [];
let ping = 0, lastPing = 0, frames = 0, lastReport = 0;
const poff = { x: 0, y: 0 };                     // guest: eases the puck onto each snapshot instead of jumping
const ios = /iPhone|iPod/.test(navigator.userAgent) && !navigator.standalone;

const rgba = (hex, a) => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${a})`;

// ---------- network ----------
const CAP = window.Capacitor?.nativePromise ? window.Capacitor : null;   // set inside the Android app
const net = CAP ? {
  subs: [],
  start(h) {
    this.subs = [CAP.addListener('Lan', 'paired', (d) => h.paired(d.role)),
      CAP.addListener('Lan', 'msg', (d) => h.msg(JSON.parse(d.data))),
      CAP.addListener('Lan', 'gone', () => h.gone())];
    CAP.nativePromise('Lan', 'start', {}).catch(() => h.gone());
  },
  send(m) { CAP.nativePromise('Lan', 'send', { data: JSON.stringify(m) }).catch(() => {}); },
  stop() { this.subs.forEach((s) => s.remove()); this.subs = []; CAP.nativePromise('Lan', 'stop', {}).catch(() => {}); },
} : !location.port ? {
  // Static hosting (Netlify, GitHub Pages): browsers connect directly (WebRTC), introduced by PeerJS's free broker.
  // The first visitor takes a lobby name and waits as host; the next one finds the name taken and joins them.
  // A lobby whose host went quiet (a phone asleep) is skipped after a few seconds for the next lobby name.
  peer: null, conn: null, h: null, timer: 0,
  start(h) { this.h = h; this.claim(0); },
  claim(k) {
    const peer = this.peer = new window.peerjs.Peer(`puckflare-lobby-${k}`);
    peer.on('connection', (c) => {
      if (this.conn) { c.close(); return; }
      this.attach(c, 0);
    });
    peer.on('error', (e) => {
      if (this.peer !== peer || this.conn?.open) return;
      if (e.type === 'unavailable-id' && !this.conn) { peer.destroy(); this.join(k); } else if (!this.conn) this.fail();
    });
  },
  join(k) {
    const peer = this.peer = new window.peerjs.Peer();
    peer.on('open', () => {
      this.attach(peer.connect(`puckflare-lobby-${k}`, { serialization: 'raw' }), 1);
      this.timer = setTimeout(() => { if (this.peer === peer) this.retry(k + 1); }, 6000);
    });
    peer.on('error', (e) => {
      if (this.peer !== peer || this.conn?.open) return;
      e.type === 'peer-unavailable' ? this.retry(k) : this.fail();   // the host just left: take its place
    });
  },
  retry(k) {
    clearTimeout(this.timer); this.conn = null; this.peer?.destroy();
    k < 6 ? this.claim(k) : this.fail();
  },
  attach(c, role) {
    this.conn = c;
    c.on('open', () => {
      clearTimeout(this.timer); if (this.conn !== c) return;
      this.peer.disconnect();                      // frees the lobby name for the next pair; the link stays up
      this.h.paired(role);
    });
    c.on('data', (d) => { if (this.conn === c) this.h.msg(JSON.parse(d)); });
    c.on('close', () => { if (this.conn === c) this.fail(); });
  },
  fail() { const h = this.h; this.stop(); h?.gone(); },
  send(m) { if (this.conn?.open) this.conn.send(JSON.stringify(m)); },
  stop() {
    clearTimeout(this.timer);
    const c = this.conn, p = this.peer; this.conn = this.peer = this.h = null;
    c?.close(); p?.destroy();
  },
} : {
  ws: null,
  start(h) {
    const ws = this.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/play`);
    ws.onmessage = (e) => { const m = JSON.parse(e.data); m.t === 'paired' ? h.paired(m.role) : m.t === 'gone' ? h.gone() : h.msg(m); };
    ws.onclose = () => { if (this.ws === ws) { this.ws = null; h.gone(); } };
  },
  send(m) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m)); },
  stop() { const ws = this.ws; this.ws = null; ws?.close(); },
};

const link = {
  paired(r) {
    role = r; linked = true; note = ''; ping = 0; lastPing = -1;
    if (role === 0) startMatch();
    else { g = newGame(); puckOn = false; winner = -1; lastHit = -1; setMode('play'); }
    sfxLink();
  },
  msg(m) {
    if (m.t === 'ping') net.send({ t: 'pong', c: m.c });
    else if (m.t === 'pong') ping = Math.round(performance.now() - m.c);
    else role === 0 ? hostMsg(m) : guestMsg(m);
  },
  gone() {
    const was = mode;
    net.stop(); linked = false; finger = null;
    note = was === 'wait' ? 'Could not connect. Try again.' : 'The other player left.';
    setMode('title');
  },
};

function findPlayer() { note = ''; setMode('wait'); net.start(link); }

function hostMsg(m) {
  if (m.t === 'aim') { g.mallets[1].tx = m.x; g.mallets[1].ty = m.y; }
  else if (m.t === 'again' && mode === 'over') startMatch();
}

function guestMsg(m) {
  if (m.t !== 's') return;
  const p = g.puck, host = g.mallets[0], me = g.mallets[1], was = [p.x, p.y];
  [p.x, p.y, p.vx, p.vy] = m.p;
  [host.tx, host.ty] = m.m;                      // the host's mallet glides to where the host has it
  puckOn = !!m.on; g.score = m.sc;
  if (puckOn && !m.md) {                         // the snapshot is half a ping old: run it forward to now
    const keep = [me.x, me.y, me.vx, me.vy];
    for (let n = Math.min(48, Math.round(ping / 2000 / STEP)); n > 0; n--) step(g, []);
    [me.x, me.y, me.vx, me.vy] = keep;
  }
  const ex = was[0] - p.x, ey = was[1] - p.y;    // small corrections are eased out; big ones (serves) jump
  if (Math.hypot(ex + poff.x, ey + poff.y) < 90) { poff.x += ex; poff.y += ey; } else poff.x = poff.y = 0;
  for (const e of m.ev) e.t === 'goal' ? goalFx(e.s, e.x) : hitFx(e);
  const md = m.md ? 'over' : 'play';
  if (md !== mode) { winner = m.w; if (md === 'over') sfxWin(); setMode(md); }
}

function sendSnap() {
  const p = g.puck, [a, b] = g.mallets, r = (v) => Math.round(v * 10) / 10;
  net.send({ t: 's', md: mode === 'over' ? 1 : 0, w: winner, on: puckOn ? 1 : 0, sc: g.score,
    p: [p.x, p.y, p.vx, p.vy].map(r), m: [a.x, a.y, b.x, b.y].map(r), ev: outbox });
  outbox = [];
}

// ---------- table (drawn once per resize) ----------
function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  cv.width = table.width = Math.round(innerWidth * dpr);
  cv.height = table.height = Math.round(innerHeight * dpr);
  cv.style.width = innerWidth + 'px'; cv.style.height = innerHeight + 'px';
  scale = Math.min(cv.width / (W + 2 * MARGIN), cv.height / (H + 2 * MARGIN));
  ox = (cv.width - W * scale) / 2; oy = (cv.height - H * scale) / 2;
  sprites.clear();
  drawTable(tctx);
}

function neon(c, col, width, blur) {             // stroke the current path as a glowing tube
  c.strokeStyle = col; c.lineWidth = width; c.shadowColor = col; c.shadowBlur = blur * scale;
  c.stroke(); c.stroke();
  c.shadowBlur = 0; c.strokeStyle = 'rgba(255,255,255,0.6)'; c.lineWidth = width * 0.35; c.stroke();
}

function drawTable(c) {
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = '#04050c'; c.fillRect(0, 0, table.width, table.height);
  c.setTransform(scale, 0, 0, scale, ox, oy);
  c.lineCap = 'round';
  for (const i of [0, 1]) {                      // each half tinted toward its owner's goal
    const gy = i ? 0 : H, gr = c.createRadialGradient(W / 2, gy, 10, W / 2, gy, H * 0.7);
    gr.addColorStop(0, rgba(COL[i], 0.2)); gr.addColorStop(1, rgba(COL[i], 0.02));
    c.fillStyle = gr; c.fillRect(0, i ? 0 : H / 2, W, H / 2);
  }
  c.beginPath();
  for (let x = 30; x < W; x += 30) { c.moveTo(x, 0); c.lineTo(x, H); }
  for (let y = 30; y < H; y += 30) { c.moveTo(0, y); c.lineTo(W, y); }
  c.strokeStyle = 'rgba(170,150,255,0.05)'; c.lineWidth = 1; c.stroke();

  c.beginPath(); c.moveTo(4, H / 2); c.lineTo(W - 4, H / 2); neon(c, MID, 3, 16);
  c.beginPath(); c.arc(W / 2, H / 2, 90, 0, TAU); neon(c, MID, 3, 16);
  c.beginPath(); c.arc(W / 2, H / 2, 7, 0, TAU); c.fillStyle = MID; c.fill();

  for (const i of [0, 1]) {
    c.save();
    if (!i) { c.translate(0, H); c.scale(1, -1); }   // draw the bottom half as a mirrored top half
    c.beginPath(); c.arc(W / 2, 0, GOAL_W / 2 + 34, 0, Math.PI); neon(c, COL[i], 3, 16);
    c.beginPath(); c.arc(W / 2, H / 2 - 130, 5, 0, TAU); c.fillStyle = COL[i]; c.fill();
    const R = 28;
    c.beginPath();
    c.moveTo(0, H / 2); c.lineTo(0, R); c.arcTo(0, 0, R, 0, R); c.lineTo(GL, 0);
    c.moveTo(GR, 0); c.lineTo(W - R, 0); c.arcTo(W, 0, W, R, R); c.lineTo(W, H / 2);
    neon(c, COL[i], 7, 26);
    c.beginPath(); c.moveTo(GL + 6, -7); c.lineTo(GR - 6, -7); neon(c, COL[i], 5, 34);
    c.restore();
  }
}

// ---------- effects ----------
function burst(x, y, col, n, speed) {
  for (let k = 0; k < n && sparks.length < 500; k++) {
    const a = Math.random() * TAU, s = speed * (0.25 + Math.random() * 0.75), life = 0.25 + Math.random() * 0.45;
    sparks.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life, max: life, col });
  }
}

function effects(dt) {
  for (let k = sparks.length - 1; k >= 0; k--) {
    const s = sparks[k], f = Math.exp(-3 * dt);
    s.x += s.vx * dt; s.y += s.vy * dt; s.vx *= f; s.vy *= f; s.life -= dt;
    if (s.life <= 0) sparks.splice(k, 1);
  }
  flash = Math.max(0, flash - dt * 2.2);
  shake = Math.max(0, shake - dt * 45);
  pop[0] = Math.max(0, pop[0] - dt * 2.5); pop[1] = Math.max(0, pop[1] - dt * 2.5);
  const live = puckOn && mode === 'play';
  const ease = Math.exp(-25 * dt); poff.x *= ease; poff.y *= ease;
  if (live) trail.push({ x: g.puck.x + poff.x, y: g.puck.y + poff.y });
  if (trail.length > 14 || (trail.length && !live)) trail.shift();
}

// ---------- sound (synthesised, no files) ----------
let ac = null, muted = localStorage.getItem('puckflare-muted') === '1', lastSfx = 0;
function unlockAudio() {
  if (!ac) { const A = window.AudioContext || window.webkitAudioContext; if (A) ac = new A(); }
  if (ac && ac.state === 'suspended') ac.resume();
}
function tone(f, dur, type, vol, at = 0, f2 = 0) {
  if (muted || !ac) return;
  const t = ac.currentTime + at, o = ac.createOscillator(), v = ac.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t);
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
  v.gain.setValueAtTime(0.0001, t); v.gain.exponentialRampToValueAtTime(vol, t + 0.004);
  v.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(v).connect(ac.destination); o.start(t); o.stop(t + dur + 0.02);
}
function sfxHit(s) {
  if (now - lastSfx < 0.03) return; lastSfx = now;
  const k = Math.min(1, s / 2000);
  tone(240 + 520 * k, 0.1, 'triangle', 0.14 + 0.26 * k, 0, 120 + 160 * k);
  tone(1500 + 900 * k, 0.035, 'square', 0.025 + 0.05 * k);
}
function sfxWall(s) {
  if (now - lastSfx < 0.03) return; lastSfx = now;
  tone(140 + s * 0.06, 0.07, 'sine', Math.min(0.22, 0.05 + s / 7000));
}
const sfxGoal = () => [523, 659, 784, 1047].forEach((f, i) => { tone(f, 0.28, 'triangle', 0.16, i * 0.07); tone(f * 2, 0.12, 'square', 0.03, i * 0.07); });
const sfxWin = () => [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.7, 'triangle', 0.13, 0.4 + i * 0.1));
const sfxLink = () => { tone(440, 0.12, 'triangle', 0.15); tone(880, 0.2, 'triangle', 0.15, 0.1); };
const buzz = (p) => { try { navigator.vibrate?.(p); } catch { /* not supported */ } };

// ---------- game flow ----------
function setMode(m) { mode = m; modeAt = now; }

function startMatch() {                          // host only
  g = newGame(); winner = -1; lastHit = -1; puckOn = true; freeze = 0.8; trail.length = 0; outbox = [];
  setMode('play');
}

function hitFx(e) {                              // both devices; the host also forwards it
  if (role === 0) outbox.push(e);
  if (e.t === 'hit') {
    lastHit = e.who;
    burst(e.x, e.y, COL[e.who], 5 + Math.min(16, e.s / 140), Math.min(1000, 200 + e.s * 0.4));
    sfxHit(e.s);
    if (e.s > 900) { buzz(12); shake = Math.max(shake, Math.min(7, e.s / 350)); }
  } else {
    burst(e.x, e.y, MID, 3 + Math.min(8, e.s / 250), 300);
    sfxWall(e.s);
  }
}

function goalFx(s, x) {
  if (role === 0) outbox.push({ t: 'goal', s, x });
  pop[s] = 1; flash = 1; flashCol = COL[s]; shake = 16;
  const y = s === 0 ? 0 : H;                     // the goal the puck went into
  burst(x, y, COL[s], 70, 1100); burst(x, y, '#ffffff', 20, 600);
  sfxGoal(); buzz(s === role ? [40, 40, 90] : 150);
}

function scored(s) {                             // host only
  g.score[s]++; goalFx(s, g.puck.x);
  puckOn = false; acc = 0;
  if (g.score[s] >= WIN) { winner = s; setMode('over'); sfxWin(); return; }
  serve(g, 1 - s); freeze = 1.1;
}

function update(dt) {
  acc += dt;
  if (role === 1) {                              // guest: predict between snapshots, the host decides
    while (acc >= STEP) { acc -= STEP; puckOn && mode === 'play' ? step(g, []) : moveMallets(g); }
    return;
  }
  const frozen = freeze > 0 || mode !== 'play';
  if (freeze > 0 && (freeze -= dt) <= 0) { puckOn = true; trail.length = 0; }
  while (acc >= STEP) {
    acc -= STEP;
    if (frozen) { moveMallets(g); continue; }  // players can line up while the puck is out
    const ev = [], s = step(g, ev);
    ev.forEach(hitFx);
    if (s >= 0) { scored(s); break; }
  }
}

// ---------- input: any finger drives this device's mallet ----------
const toView = (e) => [(e.clientX * dpr - ox) / scale, (e.clientY * dpr - oy) / scale];
const toWorld = (e) => { const [x, y] = toView(e); return role ? [W - x, H - y] : [x, y]; };

function aim(x, y) { const m = g.mallets[role]; m.tx = x; m.ty = y; aimDirty = true; }

function goFullscreen() {           // phones: hide the address bar (the app is already full screen)
  const el = document.documentElement;
  if (CAP || document.fullscreenElement || !el.requestFullscreen) return;
  el.requestFullscreen({ navigationUI: 'hide' }).then(() => screen.orientation?.lock?.('portrait')).catch(() => {});
}

cv.addEventListener('pointerdown', (e) => {
  e.preventDefault(); unlockAudio(); goFullscreen();
  const [x, y] = toView(e);
  if (mode !== 'play') {
    if (Math.abs(x - W / 2) < 120 && Math.abs(y - SOUND_Y) < 34) {
      muted = !muted; localStorage.setItem('puckflare-muted', muted ? '1' : '0'); tone(660, 0.1, 'triangle', 0.15);
      return;
    }
    if (mode === 'title') { findPlayer(); return; }
    if (mode === 'wait') { net.stop(); note = ''; setMode('title'); return; }
    if (now - modeAt < 1.2) return;              // over: a short pause so a stray swipe doesn't restart
    role === 0 ? startMatch() : net.send({ t: 'again' });
  }
  finger = e.pointerId; aim(...toWorld(e));
  try { cv.setPointerCapture(e.pointerId); } catch { /* finger already gone */ }
});
cv.addEventListener('pointermove', (e) => { if (e.pointerId === finger) aim(...toWorld(e)); });
cv.addEventListener('pointerup', (e) => { if (e.pointerId === finger) { aim(...toWorld(e)); finger = null; } });   // fast swipes end here
cv.addEventListener('pointercancel', (e) => { if (e.pointerId === finger) finger = null; });
cv.addEventListener('contextmenu', (e) => e.preventDefault());
addEventListener('resize', resize);

// ---------- drawing ----------
// Glows are painted once into small canvases and stamped each frame: shadowBlur every frame was the big cost.
const sprites = new Map();
function sprite(key, w, h, paint) {              // w, h in table units; paint draws centred on 0,0
  let s = sprites.get(key);
  if (!s) {
    if (sprites.size > 300) sprites.clear();
    s = document.createElement('canvas');
    s.width = Math.ceil(w * scale); s.height = Math.ceil(h * scale); s.w = w; s.h = h;
    const c = s.getContext('2d');
    c.setTransform(scale, 0, 0, scale, s.width / 2, s.height / 2); paint(c);
    sprites.set(key, s);
  }
  return s;
}
const stamp = (s, x, y) => ctx.drawImage(s, x - s.w / 2, y - s.h / 2, s.w, s.h);

function text(str, x, y, size, col, alpha = 1) {
  const font = `800 ${size}px system-ui, "Segoe UI", Roboto, sans-serif`, key = `t${size}${col}${str}`;
  if (!sprites.has(key)) ctx.font = font;
  const s = sprite(key, ctx.measureText(str).width + size * 1.6, size * 2.2, (c) => {
    c.font = font; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.shadowColor = col; c.shadowBlur = size * 0.5 * scale;
    c.fillStyle = col; c.fillText(str, 0, 0);
    c.shadowBlur = 0; c.fillStyle = 'rgba(255,255,255,0.55)'; c.fillText(str, 0, 0);
  });
  ctx.globalAlpha = alpha; stamp(s, x, y); ctx.globalAlpha = 1;
}

function disc(c, r, col, fill, ring, blur) {
  c.beginPath(); c.arc(0, 0, r, 0, TAU);
  c.shadowColor = col; c.shadowBlur = blur * scale;
  c.fillStyle = fill; c.fill();
  c.strokeStyle = col; c.lineWidth = ring; c.stroke();
  c.shadowBlur = 0;
}
const puckSprite = (col) => sprite('p' + col, (PUCK_R + 40) * 2, (PUCK_R + 40) * 2, (c) => {
  disc(c, PUCK_R, col, rgba(col, 0.3), 5, 30);
  disc(c, PUCK_R * 0.45, '#ffffff', '#ffffff', 0.01, 14);
});
const malletSprite = (i) => sprite('m' + i, (MALLET_R + 40) * 2, (MALLET_R + 40) * 2, (c) => {
  disc(c, MALLET_R, COL[i], rgba(COL[i], 0.16), 6, 30);
  disc(c, MALLET_R * 0.42, COL[i], rgba(COL[i], 0.35), 4, 18);
  c.beginPath(); c.arc(0, 0, MALLET_R - 1, 0, TAU);
  c.strokeStyle = 'rgba(255,255,255,0.65)'; c.lineWidth = 2; c.stroke();
});

const viewTf = () => ctx.setTransform(scale, 0, 0, scale, ox, oy);
function worldTf(sx, sy) {          // the guest sees the table turned round, so its own goal is at the bottom
  if (role) ctx.setTransform(-scale, 0, 0, -scale, ox + W * scale + sx, oy + H * scale + sy);
  else ctx.setTransform(scale, 0, 0, scale, ox + sx, oy + sy);
}

function draw() {
  const sx = (Math.random() - 0.5) * shake * scale, sy = (Math.random() - 0.5) * shake * scale;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#04050c'; ctx.fillRect(0, 0, cv.width, cv.height);
  if (role) ctx.setTransform(-1, 0, 0, -1, cv.width, cv.height);
  ctx.drawImage(table, sx, sy);

  viewTf();                                      // scores by the right wall: mine below the line
  if (mode === 'play' || mode === 'over') for (const [i, y] of [[role, H / 2 + 62], [1 - role, H / 2 - 62]]) {
    ctx.save(); ctx.translate(W - 44, y); ctx.scale(1 + pop[i] * 0.7, 1 + pop[i] * 0.7);
    text(String(g.score[i]), 0, 0, 56, COL[i], 0.9);
    ctx.restore();
  }

  worldTf(sx, sy);
  ctx.globalCompositeOperation = 'lighter';
  for (const s of sparks) {
    ctx.strokeStyle = rgba(s.col, s.life / s.max); ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.x - s.vx * 0.025, s.y - s.vy * 0.025); ctx.stroke();
  }
  const pc = lastHit < 0 ? '#ffffff' : COL[lastHit];
  ctx.lineCap = 'round';
  for (let k = 1; k < trail.length; k++) {
    const f = k / trail.length;
    ctx.strokeStyle = rgba(pc, 0.28 * f); ctx.lineWidth = PUCK_R * 1.8 * f;
    ctx.beginPath(); ctx.moveTo(trail[k - 1].x, trail[k - 1].y); ctx.lineTo(trail[k].x, trail[k].y); ctx.stroke();
  }
  ctx.globalCompositeOperation = 'source-over';

  if (puckOn && mode !== 'title' && mode !== 'wait') stamp(puckSprite(pc), g.puck.x + poff.x, g.puck.y + poff.y);
  g.mallets.forEach((m, i) => stamp(malletSprite(i), m.x, m.y));

  if (linked && ping) {                          // ping, top left
    viewTf(); ctx.font = '700 15px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillStyle = ping < 60 ? 'rgba(120,255,200,0.75)' : ping < 120 ? 'rgba(255,220,120,0.8)' : 'rgba(255,110,130,0.85)';
    ctx.fillText(`${ping} ms`, 14, 12);
  }

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (flash > 0) { ctx.fillStyle = rgba(flashCol, flash * 0.28); ctx.fillRect(0, 0, cv.width, cv.height); }
  if (mode !== 'play') menu();
}

function menu() {
  ctx.fillStyle = 'rgba(2,3,10,0.6)'; ctx.fillRect(0, 0, cv.width, cv.height);
  viewTf();
  const pulse = 0.55 + 0.45 * Math.sin(now * 4), me = COL[role];
  if (mode === 'title') {
    text('PUCK', W / 2, H / 2 - 38, 76, COL[0]);
    text('FLARE', W / 2, H / 2 + 38, 76, COL[1]);
    if (note) text(note, W / 2, H * 0.68, 22, COL[1]);
    text('TOUCH TO PLAY', W / 2, H * 0.78, 34, COL[0], pulse);
    text(CAP ? 'Two devices on the same Wi-Fi' : 'Two players on this link', W / 2, H * 0.78 + 46, 20, MID, 0.85);
    text(`First to ${WIN} wins`, W / 2, H * 0.78 + 76, 18, MID, 0.7);
    if (ios) text('Full screen: Share, then Add to Home Screen', W / 2, H - 26, 15, MID, 0.7);
  } else if (mode === 'wait') {
    text('LOOKING FOR A PLAYER' + '.'.repeat(1 + Math.floor(now * 2) % 3), W / 2, H / 2 - 30, 30, COL[0]);
    text(CAP ? 'Open Puckflare on another device on this Wi-Fi' : 'Open this link on another device', W / 2, H / 2 + 20, 19, MID, 0.9);
    text('TOUCH TO CANCEL', W / 2, H * 0.8, 24, MID, pulse);
  } else {
    const won = winner === role;
    text(won ? 'YOU WIN' : 'YOU LOSE', W / 2, H / 2 - 60, won ? 80 : 60, won ? me : COL[1 - role]);
    text(`${g.score[role]} - ${g.score[1 - role]}`, W / 2, H / 2 + 10, 34, MID, 0.9);
    if (now - modeAt > 1.2) text('TOUCH FOR REMATCH', W / 2, H * 0.8, 26, me, pulse);
  }
  text(muted ? 'SOUND OFF' : 'SOUND ON', W / 2, SOUND_Y, 22, muted ? '#777799' : MID);
}

function frame(t) {
  const dt = Math.min(0.05, (t - last) / 1000); last = t; now += dt;
  if (mode === 'play' || mode === 'over') update(dt);
  if (linked && now - lastSend >= 1 / 61) {
    lastSend = now;
    if (role === 0) sendSnap();
    else if (aimDirty) { const m = g.mallets[1]; net.send({ t: 'aim', x: Math.round(m.tx), y: Math.round(m.ty) }); aimDirty = false; }
  }
  if (linked && now - lastPing >= 1) { lastPing = now; net.send({ t: 'ping', c: performance.now() }); }
  effects(dt);
  draw();
  frames++;                                      // local server: report frame rate and ping to its window
  if (!CAP && location.port && mode === 'play' && now - lastReport >= 10) {
    try { navigator.sendBeacon('log', `play ${role ? 'guest' : 'host'}: ${Math.round(frames / (now - lastReport))} fps, ping ${ping} ms`); } catch { /* no beacon */ }
    lastReport = now; frames = 0;
  } else if (mode !== 'play') { lastReport = now; frames = 0; }
  requestAnimationFrame(frame);
}

resize();
requestAnimationFrame(frame);

// The director: one clock, one match, one screen.
import gym from '../gym/gym.json';
import meta from '../model/g1.json';
import farData from '../model/g1.bin?url';
import nearData from '../model/g1-near.bin?url';
import gymData from '../gym/gym.bin?url';
import dela from './ui/fonts/dela.woff2?url';
import sofia from './ui/fonts/sofia.woff2?url';
import { LINKS, Rig, TORSO } from './rig.js';
import { Match } from './match/match.js';
import { BEAT, HALF, R, WIDE, own } from './match/court.js';
import { HIT } from './match/brain.js';
import { QUALITY, World } from './view/world.js';
import { Actors } from './view/actors.js';
import { Cues, Streak, Tails } from './view/fx.js';
import { ANGLES, Cameraman, POSTCARDS, SHOTS, TV, aside, clamp, mix, smooth } from './view/camera.js';
import { Sound } from './sound/sound.js';
import { Input } from './input.js';

const $ = (id) => document.getElementById(id), body = document.body;
/** The ball on the loading screen climbs from the floor (0) to above the net (1). */
const loading = (p) => { const e = $('load'), n = Math.round(p * 100); e.style.setProperty('--p', p); e.setAttribute('aria-valuenow', n); e.querySelector('b').textContent = n + '%'; };
/** An asset is a file next to the page, or a part of the page itself in the single-file build. `got` hears how many bytes have come. */
async function bytes(uri, got) {
  if (uri.startsWith('data:')) return Uint8Array.from(atob(uri.slice(uri.indexOf(',') + 1)), (c) => c.charCodeAt(0));
  const answer = await fetch(uri);
  if (!answer.ok) throw new Error(`${uri}: ${answer.status}`);
  if (!got || !answer.body) return new Uint8Array(await answer.arrayBuffer());
  const parts = [];
  let n = 0;
  for (const reader = answer.body.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); n += value.length;
    got(value.length);
  }
  const all = new Uint8Array(n);
  parts.reduce((o, part) => (all.set(part, o), o + part.length), 0);
  return all;
}
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const store = { get(k, d) { try { return localStorage.getItem('above-the-net.' + k) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('above-the-net.' + k, v); } catch { /* private window */ } } };
/** Let the screen show what has changed. A page in the background draws no frames: go on without it. */
const paint = () => new Promise((r) => { requestAnimationFrame(() => setTimeout(r, 0)); setTimeout(r, 250); });

// ---------------------------------------------------------------- set the scene
const ask = new URLSearchParams(location.search), manual = ask.has('still');
const phone = matchMedia('(pointer: coarse)').matches, quality = QUALITY[ask.get('quality')] ?? (phone ? QUALITY.low : QUALITY.high);
if (manual) window.keepDrawing = true;
loading(0.05);
// The models come in while the shaders compile.
const need = { gym: gymData, far: farData, ...(quality.lods[0] === 0 && { near: nearData }) }, total = Object.keys(need).reduce((a, k) => a + (meta.files[k] ?? gym.pack.size), 0);
let here = 0;
const files = Promise.all(Object.entries(need).map(async ([k, uri]) => [k, await bytes(uri, (n) => { here += n; loading(0.05 + 0.6 * Math.min(1, here / total)); })])).then(Object.fromEntries);
const fonts = Promise.all([['Dela', dela], ['Sofia', sofia]].map(async ([name, uri]) => {
  try { document.fonts.add(await new FontFace(name, (await bytes(uri)).buffer, name === 'Sofia' ? { weight: '100 1000' } : {}).load()); } catch { /* the fallback fonts are fine */ }
}));
const rig = new Rig(meta), world = new World($('view'), quality), actors = new Actors(world), tails = new Tails(world, 8), streak = new Streak(world), cues = new Cues(world);
const [models] = await Promise.all([files, fonts]);
world.load(models.gym);
loading(0.72);
await paint();
actors.load(models);
loading(0.8);
await world.ready((k) => loading(0.8 + 0.15 * k));
const film = new Cameraman(world.camera), sound = new Sound(), input = new Input($('view'));
const resize = () => world.resize(innerWidth, innerHeight);
resize();
addEventListener('resize', resize);

// ---------------------------------------------------------------- state
const game = { mode: 'title', paused: false, level: 1, target: 7, user: 0, tv: 0 };
let match, speed = 1, clock = 0, evening = 0, lampClock = null, hold = 0, dead = 0, stop = 0, shotAt = null, postcard = { n: 0, t: 0 }, replay = null, puff = 9, taught = {}, pressed = 0;
const faces = Array.from({ length: 8 }, (_, i) => ({ lids: 1, gx: 0, gy: 0, mood: 0, blink: 1 + i * 0.7, goal: 0 }));
const film8 = [], spare = []; // the last seconds, for replays, and frames to use again
let moments = [];
let age = 0, queue = [];
const after = (s, fn) => queue.push({ t: age + s, fn }); // runs with the picture, also while the match is paused

function begin({ user, level = game.level, target = game.target, seed = (Math.random() * 1e9) | 0 }) {
  match = new Match(rig, { seed, target, user, levels: [user === null ? level : 1, level] });
  match.on(hear);
  Object.assign(game, { user });
  spare.push(...film8); film8.length = 0; moments = []; replay = null; hold = dead = stop = 0; shotAt = null; lampClock = null; taught = {};
  world.evening.lamps.fill(0);
  evening = user === null && game.mode === 'title' ? 0.3 : 0;
  tails.fresh = true;
  faces.forEach((f) => (f.goal = 0));
  match.start();
  score();
  $('rally').classList.remove('on');
}
const progress = () => (game.mode === 'title' || game.mode === 'lab' ? 0.3 + 0.3 * (0.5 - 0.5 * Math.cos(clock * 0.03)) : match.phase === 'over' ? 1 : 0.85 * clamp(Math.max(...match.score) / Math.max(1, match.target - 1), 0, 1));

// ---------------------------------------------------------------- words
const fade = (on) => $('fade').classList.toggle('on', on);
function score() {
  match.score.forEach((v, i) => { const c = $('s' + i); if (c.textContent !== String(v)) { c.textContent = v; c.classList.remove('flip'); void c.offsetWidth; c.classList.add('flip'); } });
  document.querySelectorAll('.side').forEach((e, i) => e.classList.toggle('serving', match.server === i));
}
function say(big, small, lost) {
  const s = $('say');
  s.children[0].textContent = big; s.children[1].textContent = small ?? '';
  s.classList.toggle('lost', !!lost); s.classList.remove('on'); void s.offsetWidth; s.classList.add('on');
}
function hint(text) { const h = $('hint'); if (text) h.textContent = text; h.classList.toggle('on', !!text); }
const project = ([x, y, z]) => { const m = world.camera.all.e, [a, b, w] = [0, 1, 3].map((r) => m[r] * x + m[r + 4] * y + m[r + 8] * z + m[r + 12]); return [((a / w) * 0.5 + 0.5) * innerWidth, (0.5 - (b / w) * 0.5) * innerHeight]; };
function pop(text, at) {
  const [x, y] = project(at), b = document.createElement('b'), i = document.createElement('i');
  i.textContent = text[0].toUpperCase() + text.slice(1); i.className = text; b.append(i);
  b.style.transform = `translate(${clamp(x, 60, innerWidth - 60)}px, ${clamp(y - 58, 90, innerHeight - 60)}px) translate(-50%, -50%)`;
  $('pops').append(b);
  setTimeout(() => b.remove(), 980);
}
const LESSON = {
  toss: 'Press to toss the ball', serve: 'Point at the far court, press when the ring closes', pass: 'Press when the ring closes',
  set: 'Point left, middle or right, then press to set', spike: 'Pick a spot. Press to hit', block: 'Follow the hitter, press to jump',
};
const CALL = { kill: 'Kill', tip: 'Tip', ace: 'Ace', block: 'Block', tool: 'Off the block', out: 'Out', error: 'In the net', antenna: 'Out', point: 'Point' };

// ---------------------------------------------------------------- what happens on court
function hear(type, e) {
  const x = e.at ? clamp(e.at[1] * -0.22, -0.8, 0.8) : 0;
  const live = game.mode !== 'title' || sound.ctx;
  if (['touch', 'floor', 'bounce', 'net', 'point', 'grade'].includes(type)) moments.push({ t: match.t, type, e: { ...e, at: e.at && [...e.at] } });
  if (!live) return;
  if (type === 'ready') { hold = 0; sound.whistle(); if (game.mode === 'play' && game.user === null) { game.tv++; film.aim(shotNow(), 0, Infinity); } }
  if (type === 'toss') sound.start(sound.place);
  if (type === 'touch') {
    const p = clamp(e.speed / 15, 0.2, 1);
    sound.hit(e.kind, p, x); sound.sing(e.kind, e.quality);
    if (e.kind === 'spike' || e.kind === 'serve' || e.kind === 'block') {
      const c = e.team ? [0.32, 0.55, 1.1] : [1.25, 0.55, 0.2];
      streak.tint.set(...c);
      film.shake((e.kind === 'spike' ? 0.75 : 0.35) * p); stop = e.kind === 'serve' ? 0.02 : 0.055;
      actors.gust(...e.at, 0.12 * p);
    }
    if (e.kind === 'spike' && e.team === game.user) hold = 0.5;
  }
  if (type === 'net') { actors.net.hit(e.at[1], e.at[2], (e.speed || 1) * (e.tape ? 0.7 : 1.7) * (match.ball.v[0] < 0 ? -1 : 1)); sound.net(e.speed || 1, x); }
  if (type === 'bounce') sound.floor(e.speed * 0.8, x);
  if (type === 'floor') { sound.floor(11, x); puff = 0; world.stage.uniforms.uPuff.value.set(e.at[0], e.at[1], 0, 0); actors.gust(e.at[0], e.at[1], 0.1, 0.16); film.shake(0.4); }
  if (type === 'crossed') {
    sound.turn(e.rally);
    if (e.rally >= 3) { const r = $('rally'); r.classList.add('on'); r.children[0].textContent = e.rally; r.children[0].classList.remove('bump'); void r.offsetWidth; r.children[0].classList.add('bump'); }
  }
  if (type === 'grade') { pop(e.grade, e.at); sound.grade(e.grade); if (e.grade === 'perfect' || e.grade === 'great') cues.ring.u.uBurst.value = 1; }
  if (type === 'point') {
    const won = game.user === null ? null : e.winner === game.user, hero = e.hero ?? e.player, kmh = Math.round(Math.hypot(...(match.shot?.flight.v0 ?? [0, 0, 0])) * 3.6);
    sound.stop(); sound.whistle(e.over);
    after(0.32, () => sound.finale(won !== false, e.over));
    dead = 0.55;
    const who = `${e.winner ? 'Cobalt' : 'Vermilion'} ${hero.number}`, note = e.hero ? (['kill', 'ace', 'tool'].includes(e.how) ? `${who}, ${kmh} km/h` : who) : `Point for ${e.winner ? 'Cobalt' : 'Vermilion'}`;
    if (game.mode !== 'title') { say(CALL[e.how] ?? 'Point', e.rally >= 6 ? `${note}. ${e.rally} times over the net` : note, won === false); after(0.42, score); }
    $('rally').classList.remove('on');
    match.players.forEach((p) => { faces[p.id].goal = p.team === e.winner ? 1 : -1; if (Math.random() < 0.7) sound.voice(clamp(-p.body.y * 0.2, -0.8, 0.8), p.team === e.winner, p.id); });
    plan(e);
  }
  if (type === 'next') { if (replay && !replay.on) { match.wait = true; run(); } else faces.forEach((f) => (f.goal = 0)); }
  if (type === 'cheer') match.team(e.team).forEach((p, i) => after(0.1 + i * 0.11, () => sound.voice(clamp(p.body.x * 0.2, -0.8, 0.8), true, p.id + i)));
  if (type === 'over') { game.ending = clock + (replay ? 1.7 : 3); }
}
function press() {
  sound.wake();
  if (game.paused || game.mode === 'title') return;
  if (replay?.on) { cut(); return; }
  if (game.mode !== 'play') return;
  pressed = 1;
  const c = match.cue, got = match.press(Math.max(speed, 0.05));
  if (got && c) taught[c.kind] = (taught[c.kind] ?? 0) + (got === 'early' || got === 'late' ? 0 : 1);
  if (got === 'early' || got === 'late') { const at = c?.at ?? match.ball.p; if (c?.kind !== 'block') pop(got, at); }
}
input.press = press;

// ---------------------------------------------------------------- replays
function plan(e) {
  if (game.mode === 'title') return;
  const touches = moments.filter((m) => m.type === 'touch' && m.t > match.t - 6), last = touches[touches.length - 1];
  if (!last) return;
  const great = e.over || (e.how === 'kill' && (match.shot.quality ?? 0) > 0.9) || e.how === 'ace' || (e.how === 'block') || e.rally >= 6;
  if (!great || (!e.over && game.lastReplay && clock - game.lastReplay < 24) || calm) return;
  const at = last.e.at, dir = at[0] < 0 ? 1 : -1, end = match.t, shot = last.e.kind;
  replay = { on: false, hit: at, land: [...e.at.slice(0, 2), 0], dir, k: 0, last: null, cuts: [] };
  const first = shot === 'block' ? 'low' : shot === 'serve' ? 'back' : at[1] > -1.4 ? 'sun' : 'low';
  replay.cuts.push({ angle: first, from: last.t - (shot === 'serve' ? 0.9 : 0.85), to: last.t + 0.07, speed: 0.42, slow: last.t });
  replay.cuts.push({ angle: shot === 'block' ? 'over' : 'chase', from: last.t - 0.03, to: end + 0.55, speed: 0.4 });
}
function run() {
  if (!replay) return;
  fade(true);
  after(0.34, () => {
    if (!replay) return;
    fade(false);
    $('say').classList.remove('on'); replay.on = true; replay.n = 0; replay.t = replay.cuts[0].from; replay.fresh = true;
    game.lastReplay = clock; tails.fresh = true;
    body.classList.add('replay'); hint(null); cues.hide(); sound.hush(0.5);
  });
}
function cut() { // back to the match
  if (!replay?.on || replay.leaving) return;
  replay.leaving = true;
  fade(true);
  after(0.34, () => {
    replay = null; tails.fresh = true;
    body.classList.remove('replay'); sound.hush(1);
    faces.forEach((f) => (f.goal = 0));
    if (match.phase === 'over') { finish(); film.aim(shotNow(), 0, Infinity); fade(false); return; }
    match.wait = false; match.arrange(true);
    film.aim(shotNow(), 0, Infinity);
    fade(false);
  });
}
function show(dt) {
  const r = replay, c = r.cuts[r.n];
  if (r.fresh) { r.fresh = false; r.start = r.t; streak.list.length = 0; }
  const s = c.slow && Math.abs(r.t - c.slow + 0.06) < 0.13 ? 0.13 : c.speed, from = r.t;
  r.t += dt * s;
  let i = film8.findIndex((f) => f.t > r.t);
  if (i < 0) i = film8.length - 1;
  const b = film8[Math.max(i, 1)], a = film8[Math.max(i, 1) - 1], u = clamp((r.t - a.t) / Math.max(b.t - a.t, 1e-4), 0, 1), d = actors.crew.data;
  for (let k = 0; k < d.length; k++) d[k] = a.bones[k] + (b.bones[k] - a.bones[k]) * u;
  match.players.forEach((p, k) => actors.dress(k, p, a.faces[k]));
  a.balls.forEach((q, k) => { const w = b.balls[k], far = Math.hypot(q[0] - w[0], q[1] - w[1], q[2] - w[2]) > 1.5; const n = u < 0.5 ? q : w; actors.ball(k, far ? w : mix(q.slice(0, 3), w.slice(0, 3), u), n.slice(3, 7), [n[7], n[8], n[9], q[10] + (w[10] - q[10]) * u]); });
  for (const m of moments) if (m.t > from && m.t <= r.t) {
    const x = clamp((m.e.at?.[1] ?? 0) * -0.2, -0.8, 0.8);
    if (m.type === 'touch') { sound.hit(m.e.kind, clamp(m.e.speed / 15, 0.2, 1), x); if (m.e.kind !== 'set') film.shake(0.5); }
    if (m.type === 'floor') { sound.floor(11, x); puff = 0; world.stage.uniforms.uPuff.value.set(m.e.at[0], m.e.at[1], 0, 0); }
    if (m.type === 'net') actors.net.hit(m.e.at[1], m.e.at[2], (m.e.speed || 1) * 1.6 * r.dir);
  }
  const ball = actors.at[a.current], k = clamp((r.t - c.from) / (c.to - c.from), 0, 1), p = [ball.x, ball.y, ball.z];
  streak.update(p, r.t, world.camera.position);
  const view = ANGLES[c.angle]({ hit: r.hit, land: r.land, dir: r.dir, k, ball: p });
  film.aim(view, dt, r.t - r.start < 0.02 ? Infinity : 7);
  if (r.t >= c.to || r.t >= film8[film8.length - 1].t - 0.01) { if (r.n < r.cuts.length - 1) { r.n++; r.t = r.cuts[r.n].from; r.fresh = true; tails.fresh = true; } else cut(); }
  return dt * s;
}
function record(close) {
  const last = film8[film8.length - 1];
  if (last && match.t - last.t < (close ? 1 / 300 : 1 / 75)) return;
  const f = film8.length > 60 && film8[0].t < match.t - 7.5 ? film8.shift() : spare.pop() ?? { bones: new Float32Array(actors.crew.data.length) };
  f.t = match.t; f.bones.set(actors.crew.data); f.current = match.current;
  f.balls = match.balls.map((b) => [...b.p, ...b.q, ...b.flat]); f.faces = faces.map((q) => ({ ...q }));
  film8.push(f);
  while (moments.length && moments[0].t < match.t - 8) moments.shift();
}

// ---------------------------------------------------------------- pointing
function point() {
  const s = game.user ? -1 : 1;
  if (input.direct) { match.aim = { x: s * input.stick.x, y: input.stick.y }; return; }
  const c = world.camera, m = c.world.e, tan = Math.tan((c.fov * Math.PI) / 360), px = input.point.x * tan * c.aspect, py = input.point.y * tan;
  const d = [0, 1, 2].map((i) => m[i] * px + m[4 + i] * py - m[8 + i]), o = [m[12], m[13], m[14]];
  if (match.cue?.kind === 'block') { const k = -o[0] / (d[0] || 1e-6); match.aim = { x: 0, y: clamp(o[1] + d[1] * k, -2.4, 2.4) }; return; }
  let k = d[2] < -1e-3 ? -o[2] / d[2] : 1e3;
  k = Math.min(k, (HALF + 1.2 - o[0]) / Math.max(d[0], 1e-3));
  match.aim = { x: clamp(o[0] + d[0] * k, -7, HALF + 1), y: clamp(o[1] + d[1] * k, -WIDE - 0.4, WIDE + 0.4) };
  input.stick.x = clamp(match.aim.x, 0.8, 4.4); input.stick.y = match.aim.y;
}
/** Where the block will rise: the pointer, as far as the blockers can still reach. */
const wall = (c) => { const y = c.player.body.y; return clamp(clamp((c.aim ?? match.aim).y, -2.4, 2.4), y - 0.5, y + 0.5); };
function mark(dt, real) {
  const c = game.mode === 'play' && !replay?.on ? match.cue : null, t = match.t, { ring, target, feet, picks, guard, arc } = cues, beat = Math.exp(-(((t - match.beat0) / BEAT) % 1 + 1) % 1 * 4);
  let r = 0, a = 0, f = 0, g = 0, p = 0, line = 0;
  ring.u.uBurst.value = Math.max(0, ring.u.uBurst.value - real * 2.6);
  if (c && c.t !== null) {
    const left = c.t - t, open = c.kind === 'spike' ? 0.85 : c.kind === 'serve' ? 1.1 : 0.9;
    if (!c.grade && left < open && left > -0.1) {
      r = smooth((open - left) / 0.18);
      ring.u.uAt.value.set(...(c.kind === 'block' ? [0, wall(c), 1.87] : c.at));
      ring.u.uR.value = ring.u.uGoal.value + Math.max(0, left) * 0.62;
      ring.u.uHot.value = smooth((0.2 * Math.max(speed, 0.2) - Math.abs(left)) / (0.12 * Math.max(speed, 0.2)));
    }
    if (c.kind === 'spike' || c.kind === 'serve') a = 1;
    if (c.kind === 'set' && c.options) p = 1;
    if (c.kind === 'block') g = 1;
    f = c.kind === 'block' || c.kind === 'spike' ? 0 : 0.8;
    if (c.player) { feet.u.uAt.value.set(c.player.body.x, c.player.body.y, 0.012); feet.u.uTurn.value += real * 1.2; }
    if (a) {
      const [x, y] = match.aimed(c.grade ? c : null, c.kind === 'serve' ? 0.2 : 0.12), tip = c.kind === 'spike' && Math.abs(x) < 1.65;
      target.u.uAt.value.set(x, y, 0.014);
      target.u.uTip.value += ((tip ? 1 : 0) - target.u.uTip.value) * (1 - Math.exp(-real * 16));
      target.u.uPulse.value = beat;
      const task = match.pending;
      if (task && task.player === c.player && left > 0.02 && left < (c.kind === 'spike' ? 0.75 : 1.4)) {
        line = c.kind === 'spike' ? 0.75 : 0.5;
        const { flight } = match.preview(task);
        cues.trace(flight, c.t, flight.falls(R) ?? c.t + 1, world.camera.position);
        arc.u.uFlow.value += real * 1.6;
      }
    }
    if (p) {
      const chosen = match.pointed(c.options, c.grade ? c : null);
      picks.forEach((m, i) => {
        const slot = [3, 0, 1][i], on = c.options.includes(slot), [x, y] = own(game.user, ...HIT[slot]);
        m.u.uAt.value.set(x, y, slot === 0 ? 2.25 : 2.2);
        m.u.uOn.value += ((chosen === slot ? 1 : 0) - m.u.uOn.value) * (1 - Math.exp(-real * 18));
        cues.fade(m, on ? 0.95 : 0, real);
      });
    }
    if (g) guard.u.uAt.value.set(0, wall(c), 1.68);
  } else if (c?.kind === 'toss') { f = 0.8; feet.u.uAt.value.set(c.player.body.x, c.player.body.y, 0.012); feet.u.uTurn.value += real * 1.2; a = 1; const [x, y] = match.aimed(null, 0.2); target.u.uAt.value.set(x, y, 0.014); target.u.uTip.value = 0; }
  if (!p) picks.forEach((m) => cues.fade(m, 0, real));
  cues.fade(ring, r, real, 30); cues.fade(target, a, real); cues.fade(feet, f, real); cues.fade(guard, g, real); cues.fade(arc, line, real, 10);
  const lesson = c && (taught[c.kind] ?? 0) < (c.kind === 'toss' ? 2 : 2) && (c.t === null || c.t - t < 1.5) ? LESSON[c.kind] : null;
  hint(game.mode === 'play' && !replay?.on ? lesson : null);
}

// ---------------------------------------------------------------- time and camera
function pace(real) {
  let s = 1, w = 9;
  const c = match.cue;
  if (dead > 0) { dead -= real; s = 0.42; }
  else if (c && c.t !== null && game.mode === 'play') {
    const left = c.t - match.t;
    if (c.kind === 'spike') { const off = match.pending?.off ?? c.t - 0.3; if (match.t > off - 0.03) { s = 0.24; w = 13; } else if (left < 0.95) s = 0.86; }
    else if (c.kind === 'serve') { if (left < 0.4) s = 0.6; }
    else if (c.kind === 'block') { if (left < 0.4) s = 0.55; }
    else if (left < 0.36) s = c.reads ? 0.55 : 0.72;
  }
  speed += (s - speed) * (1 - Math.exp(-real * w));
  if (stop > 0) { stop -= real; return speed * 0.12; }
  return speed;
}
function shotNow() {
  const aspect = innerWidth / innerHeight, ball = match.ball.p, c = match.cue, base = { ball, aspect };
  if (game.mode === 'title') { const p = POSTCARDS[postcard.n % POSTCARDS.length]((clock - postcard.t) / 11); if (aspect < 1) p.fov = Math.min(74, p.fov * 1.25); return aside(p, aspect); }
  if (match.phase === 'over') { // from beyond the side line, closing in while the winners get together under the windows
    const x = match.winner ? 2.3 : -2.3, near = smooth((match.t - match.ended - 1.2) / 4), tall = aspect < 1, a = Math.sin(clock * 0.14);
    return aside({ eye: mix([x, -6.6, 1.7], [x + 0.6 * a, tall ? -5.9 : -4.85, 0.72], near), at: [x, -0.4, tall ? 0.36 : 1.04], fov: tall ? 54 : 42 }, aspect);
  }
  if (game.mode === 'play' && game.user === 0) {
    const s = match.at(0, 0).body, serving = match.server === 0 && (match.phase === 'serve' || match.phase === 'toss' || (match.phase === 'ready' && Math.abs(s.x) > HALF + 0.9));
    if (serving) return SHOTS.serve({ ...base, who: { x: Math.min(s.x, -5.6), y: s.y } });
    if (c?.kind === 'spike') shotAt = [...c.at];
    if (shotAt && (hold > 0 || (c?.kind === 'spike' && c.t - match.t < 0.8))) return SHOTS.top({ ...base, at: shotAt });
  }
  if (game.user === null) return TV[game.tv % TV.length](base);
  return SHOTS.court(base);
}

// ---------------------------------------------------------------- one frame
const feet = Array.from({ length: 8 }, () => ({ vx: 0, vy: 0, air: false, rest: 0 }));
function look(dt, sim) {
  match.players.forEach((p, i) => { // rubber on varnish: hard stops squeak, landings thump
    const f = feet[i], b = p.body, a = sim > 1e-4 ? Math.hypot(b.vx - f.vx, b.vy - f.vy) / sim : 0, air = !!b.jump && match.t > b.jump.off && match.t < b.jump.land, pan = clamp(b.y * -0.22, -0.8, 0.8);
    f.vx = b.vx; f.vy = b.vy; f.rest -= sim;
    if (f.air && !air) sound.step_(pan, 2.2);
    f.air = air;
    if (a > 11 && f.rest < 0 && !air) { f.rest = 0.35 + Math.random() * 0.5; sound.squeak(pan, Math.min(1.6, a / 14)); }
  });
  const { x, y, z } = world.camera.position, to = match.phase === 'over' ? [x, y, z] : match.ball.p; // the eyes follow the ball, and after the last one whoever is watching
  match.players.forEach((p, i) => {
    const f = faces[i], d = actors.crew.data, b = i * LINKS * 12 + TORSO * 12, v = [to[0] - d[b + 3], to[1] - d[b + 7], to[2] - d[b + 11] - 0.42], l = Math.hypot(...v) || 1;
    const y = (d[b + 1] * v[0] + d[b + 5] * v[1] + d[b + 9] * v[2]) / l, z = (d[b + 2] * v[0] + d[b + 6] * v[1] + d[b + 10] * v[2]) / l, k = 1 - Math.exp(-dt * 14);
    f.gx += (clamp(y * 1.5, -1, 1) - f.gx) * k; f.gy += (clamp(z * 1.4, -1, 1) - f.gy) * k;
    f.mood += (f.goal - f.mood) * (1 - Math.exp(-dt * 8));
    f.blink -= dt;
    if (f.blink < 0) f.blink = 1.4 + Math.random() * 3.6;
    f.lids = f.blink < 0.13 ? Math.abs(f.blink / 0.065 - 1) : p.body.act?.name === 'spike' ? 0.62 : 1;
  });
}
function finish() {
  game.mode = 'result'; body.classList.add('over'); $('say').classList.remove('on');
  const [a, b] = match.score, won = game.user === null ? null : match.winner === game.user, sum = (k) => [0, 1].map((t) => match.players.filter((p) => p.team === t).reduce((s, p) => s + p.stats[k], 0));
  const r = $('result');
  r.querySelector('h2').textContent = won === null ? (match.winner ? 'Cobalt wins' : 'Vermilion wins') : won ? 'You win' : 'Cobalt wins';
  r.querySelector('.final').textContent = `${a}\u2013${b}`;
  r.querySelector('tbody').replaceChildren(...[['kills', 'Kills'], ['aces', 'Aces'], ['blocks', 'Blocks'], ['digs', 'Digs']].map(([k, name]) => { const tr = document.createElement('tr'), [x, y] = sum(k); for (const s of [x, name, y]) { const td = document.createElement('td'); td.textContent = s; tr.append(td); } return tr; }));
  const best = [...match.players].sort((p, q) => q.stats.kills + q.stats.aces + q.stats.blocks + q.stats.digs * 0.3 - (p.stats.kills + p.stats.aces + p.stats.blocks + p.stats.digs * 0.3))[0];
  r.querySelector('.hero').textContent = `Player of the match: ${best.team ? 'Cobalt' : 'Vermilion'} ${best.number}. Longest rally: ${match.best} times over the net.`;
  r.hidden = false; hint(null); cues.hide();
  setTimeout(() => $('again').focus({ preventScroll: true }), 50);
}
/**
 * Hold the frame rate by giving up pixels, and ask for them back when it has been smooth for a while.
 * Some browsers stop at 30 frames when the battery is low, however small the picture. Then fewer pixels
 * buy nothing: the picture gets its size back and 30 becomes the goal.
 */
const rate = { mean: 1 / 60, goal: 1 / 60, wait: 2, smooth: 0, cap: 1, from: null };
function tune(real) {
  if (document.hidden || real > 0.2) return;
  rate.mean += (real - rate.mean) * (1 - Math.exp(-real / 0.6));
  if ((rate.wait -= real) > 0) return;
  const { mean, goal, from } = rate, scale = world.scale;
  if (mean < goal * 0.7) { rate.goal = 1 / 60; rate.from = null; } // the brake is off again
  if (mean > goal * 1.1 && scale > 0.5) {
    rate.from ??= { scale, mean };
    if (from && scale < from.scale * 0.76 && mean > from.mean * 0.93) { world.scale = from.scale; rate.goal = mean; rate.from = null; rate.wait = 1; }
    else { rate.cap = scale * 0.96; world.scale = Math.max(0.5, scale * clamp(Math.sqrt(goal / mean), 0.8, 0.94)); rate.wait = 0.8; }
  } else if (mean < goal * 1.05 && (rate.smooth += real) > 20 && scale < rate.cap) { world.scale = Math.min(rate.cap, scale * 1.06); rate.cap = Math.min(1, rate.cap * 1.03); rate.from = null; rate.wait = 1.2; } else return;
  resize();
  rate.smooth = 0;
}
function frame(real) {
  input.poll(real);
  const dt = game.paused ? 0 : real;
  clock += dt; age += real;
  if (queue.length) { const due = queue.filter((q) => q.t <= age); queue = queue.filter((q) => q.t > age); due.forEach((q) => q.fn()); }
  let sim = 0;
  if (game.mode === 'lab') sim = lab.frame(dt);
  else if (replay?.on) sim = show(dt);
  else {
    if (game.mode === 'play' && game.user !== null) point();
    sim = dt * pace(dt);
    // Around a touch the match is filmed at 240 frames a second: a replay shows the ball sink into the arms.
    const close = game.mode !== 'title' && (match.pending && Math.abs(match.pending.t - match.t) < 0.06 || match.t - (match.shot?.t ?? -9) < 0.06);
    for (let left = sim; left > 1e-6;) {
      const step = close && left > 1 / 200 ? 1 / 240 : left;
      match.advance(step);
      left -= step;
      if (left > 1e-6) { match.players.forEach((p, i) => actors.crew.write(i, p.body.pose)); record(close); }
    }
    look(dt, sim);
    match.players.forEach((p, i) => actors.robot(i, p.body.pose, p, faces[i]));
    match.balls.forEach((b, i) => actors.ball(i, b.p, b.q, b.flat));
    if (game.mode !== 'title') record(close);
    streak.update(match.ball.p, match.t, world.camera.position);
    if (game.mode === 'title' && clock - postcard.t > 11) { if (match.phase === 'over') begin({ user: null, level: 1, target: 25 }); postcard = { n: postcard.n + 1, t: clock }; film.aim(shotNow(), 0, Infinity); }
    film.aim(shotNow(), dt, game.mode === 'title' ? Infinity : match.cue?.kind === 'spike' ? 6.2 : 4.2);
    hold -= dt;
  }
  if (game.ending && clock > game.ending && match.phase === 'over' && game.mode === 'play' && !replay?.on) { game.ending = 0; if (replay) run(); else finish(); }
  tails.update(actors.crew.data, sim, LINKS);
  actors.update(sim, clock);
  puff += dt;
  world.stage.uniforms.uPuff.value.z = 0.12 + puff * 1.5; world.stage.uniforms.uPuff.value.w = Math.max(0, 0.9 - puff * 2.2);
  world.stage.uniforms.uClock.value = 4.62 + evening * 1.5;
  // The sun waits for the score, then catches up.
  const goal = progress(), lamps = world.evening.lamps;
  evening += clamp(goal - evening, -dt * 0.2, dt * (goal >= 1 ? 0.045 : 0.04));
  if (evening > 0.9 && game.mode !== 'title') {
    lampClock ??= clock;
    for (let i = 0; i < 10; i++) { const on = clock - lampClock - Math.floor(i / 2) * 0.42; if (on > 0 && !lamps[i]) { lamps[i] = 0.01; if (i % 2 === 0) sound.lamp(); } if (on > 0) lamps[i] = Math.min(1, (on < 0.25 ? 0.5 * Math.abs(Math.sin(on * 40)) : 0.35 + on * 0.4)); }
  }
  film.apply(dt, calm);
  mark(sim, dt);
  world.look.focus += ((match.cue?.kind === 'spike' && speed < 0.6 && game.mode === 'play' && !replay?.on ? 1 : replay?.on ? 0.35 : 0) - world.look.focus) * (1 - Math.exp(-dt * 7));
  const alive = !game.paused && !replay?.on && game.mode !== 'lab' && (match.phase === 'toss' || match.phase === 'rally');
  sound.tick(match.t, match.beat0, alive ? speed : 0, alive);
  sound.cicadas(evening, !alive && !game.paused);
  world.render({ evening, time: clock });
}

// ---------------------------------------------------------------- menus
const pick = (name) => +document.querySelector(`input[name=${name}]:checked`).value;
for (const [name, d] of [['level', 1], ['target', 7]]) { const el = document.querySelector(`input[name=${name}][value="${store.get(name, d)}"]`); if (el) el.checked = true; document.querySelectorAll(`input[name=${name}]`).forEach((e) => e.addEventListener('change', () => { store.set(name, e.value); sound.wake(); sound.click(); })); }
function enter(user) {
  sound.wake(); sound.click();
  game.level = pick('level'); game.target = pick('target');
  $('title').classList.add('gone'); $('result').hidden = true; $('pause').hidden = true;
  fade(true);
  after(0.38, () => {
    game.mode = 'play'; game.paused = false; game.ending = 0; game.lastReplay = 0;
    body.classList.add('playing'); body.classList.remove('replay', 'over');
    sound.hush(1);
    begin({ user, level: game.level, target: game.target });
    film.aim(shotNow(), 0, Infinity);
    fade(false);
    $('view').focus?.();
    document.activeElement?.blur?.();
  });
}
let lab = null;
/** The lab brings its own simulator and networks: they are fetched when somebody wants to see it. */
async function learn(pro = false) {
  if (game.mode === 'lab') { lab.pro(); sound.click(); return; }
  sound.wake(); sound.click();
  $('learn').disabled = $('pro').disabled = true; $('learn').textContent = 'One moment';
  try {
    lab ??= await (await import('./lab/lab.js')).Lab.open(bytes, { rig, actors, tails, film, sound, world, project });
    $('title').classList.add('gone'); fade(true);
    after(0.38, () => {
      game.mode = 'lab'; game.paused = false; body.classList.add('playing', 'lab'); cues.hide(); hint(null);
      $('lab').hidden = false; lab.arrange(); if (pro) lab.pro(true); sound.hush(1); fade(false); document.activeElement?.blur?.();
    });
    $('learn').textContent = 'See them learn';
  } catch (e) { console.error(e); $('learn').textContent = 'The lab did not load'; }
  $('learn').disabled = $('pro').disabled = false;
}
$('learn').onclick = () => learn(); $('pro').onclick = () => learn(true); $('out').onclick = () => leave();
function leave() {
  sound.click(false); sound.stop();
  fade(true);
  after(0.38, () => {
    if (game.mode === 'lab') { lab.leave(); $('lab').hidden = true; body.classList.remove('lab'); tails.fresh = true; }
    game.mode = 'title'; game.paused = false; game.ending = 0;
    body.classList.remove('playing', 'replay', 'over');
    $('pause').hidden = true; $('result').hidden = true; $('title').classList.remove('gone');
    cues.hide(); hint(null); sound.hush(0.4);
    begin({ user: null, level: 1, target: 25 });
    postcard = { n: 0, t: clock };
    fade(false);
  });
}
function pause(on = !game.paused) {
  if (game.mode !== 'play') return;
  game.paused = on; $('pause').hidden = !on; sound.click(!on);
  if (on) $('resume').focus({ preventScroll: true }); else document.activeElement?.blur?.();
}
const mute = (off = sound.on) => { sound.wake(); sound.mute(off); body.classList.toggle('muted', off); store.set('mute', off ? 1 : 0); };
$('play').onclick = () => enter(0);
$('watch').onclick = () => enter(null);
$('again').onclick = () => enter(game.user);
$('home').onclick = leave; $('quit').onclick = leave;
$('resume').onclick = () => pause(false);
$('hold').onclick = () => pause();
$('mute').onclick = () => mute();
input.command = (c) => { if (c === 'pause') pause(); if (c === 'mute') mute(); if (c === 'photo') body.classList.toggle('photo'); if (c === 'blur' && game.mode === 'play' && game.user !== null) pause(true); if (c === 'full') (document.fullscreenElement ? document.exitFullscreen?.() : document.documentElement.requestFullscreen?.())?.catch?.(() => {}); };
if (store.get('mute', '0') === '1') { sound.on = false; body.classList.add('muted'); }
document.addEventListener('visibilitychange', () => { if (document.hidden && game.mode === 'play' && game.user !== null) pause(true); });

begin({ user: null, level: 1, target: 25 });
sound.hush(0.4);
postcard.t = clock;
film.aim(shotNow(), 0, Infinity);
loading(0.95);
await paint();
frame(1 / 60);
loading(1);
body.classList.remove('loading');
$('play').disabled = $('watch').disabled = $('learn').disabled = $('pro').disabled = false;
if (ask.has('lab')) learn(ask.get('lab') === 'pro');
$('load').classList.add('done');
if (manual) $('load').remove(); else setTimeout(() => $('load').remove(), 800);
let last = performance.now();
if (!manual) requestAnimationFrame(function loop(now) {
  const real = Math.min((now - last) / 1000, 0.25);
  last = now;
  frame(Math.min(real, 0.05));
  tune(real);
  requestAnimationFrame(loop);
});
Object.defineProperties(game, { lab: { get: () => lab }, match: { get: () => match }, replay: { get: () => replay } });
Object.assign(window, { game: Object.assign(game, { world, film, frame, enter, press, input, sound, actors }), ready: true });


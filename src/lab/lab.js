// The lab: the gym on a day without a match. Robots practise, and nobody animates them: what they do is decided by
// networks and settled by physics, here in the page. This file is the screen; practice.js is what happens on it.
import { clamp } from '../motion/body.js';
import { engine, load, Practice } from './practice.js';
import { SPOT } from './coach.js';
import { changed, read, write } from './knobs.js';
import { Rally } from './rally.js';
import { Panel } from './panel.js';
import model from '../../model/g1.json';
import facts from '../../lab/results.json';
import fast from '../../lab/live.wasm?url';
import plain from '../../lab/plain.wasm?url';
import netFile from '../../lab/nets.bin?url';

const $ = (id) => document.getElementById(id), SKILLS = ['pass', 'set', 'spike', 'serve'];
export const amount = (n) => (n < 1e6 ? `${Math.round(n / 1e3)} K` : n < 1e9 ? `${Math.round(n / 1e6)} M` : `${(n / 1e9).toFixed(1)} B`);
const share = ([balls, on]) => { const p = (100 * on) / balls; return `${p >= 99.95 || p < 0.05 ? Math.round(p) : p.toFixed(1)}%`; };
const mean = (e) => { const m = e.touches / (e.rallies || 1); return m < 10 ? m.toFixed(1) : Math.round(m); };
const PERIOD = { pass: 2.9, set: 2.7, spike: 3.7, serve: 4.6 };

export class Lab {
  /** Fetch what the lab needs and nobody else. `bytes(uri)` reads a file, `tools` are the game's own. */
  static async open(bytes, tools) {
    const [a, b, nets] = await Promise.all([fast, plain, netFile].map((u) => bytes(u)));
    const set = read(new URLSearchParams(location.hash.slice(1)).get('lab') ?? '');
    return new Lab(await engine(a, b, nets, set.bits), { ...tools, set, files: { model, fast: a, plain: b, nets } });
  }
  constructor(L, { set, files, rig, actors, tails, film, sound, world, project }) {
    Object.assign(this, { set, files, actors, tails, film, sound, world, project, skill: 'pass', view: 'rally', stage: facts.stages.length - 1, slow: 1, pace: 1, number: 0, next: 0, clock: 0 });
    this.hall = new Practice(rig, L);
    this.hall.change(set);
    this.hall.hear = (type, p, e) => this.hear(type, p, e);
    this.faces = Array.from({ length: 8 }, (_, i) => ({ lids: 1, gx: 0, gy: 0, mood: 0, goal: 0, blink: 1 + i * 0.6 }));
    this.tags = Array.from({ length: 6 }, () => { const e = document.createElement('div'); e.className = 'tag'; e.innerHTML = '<b></b><span></span>'; $('tags').append(e); return e; });
    this.motors = Array.from({ length: 29 }, () => { const e = document.createElement('i'); $('motors').append(e); return e; });
    this.cells = $('cells').getContext('2d');
    for (const [name, key] of [['skill', 'skill'], ['labview', 'view']]) document.querySelectorAll(`input[name=${name}]`).forEach((e) => e.addEventListener('change', () => { sound.wake(); sound.click(); this[key] = e.value; this.arrange(); }));
    const last = facts.stages.length - 1;
    $('stage').max = last; $('stage').value = this.stage;
    $('marks').innerHTML = facts.stages.map((s, i) => `<li style="left:${(100 * i) / last}%">${s.steps ? amount(s.steps) : 'No practice'}</li>`).join('');
    $('stage').addEventListener('input', (e) => {
      this.stage = +e.target.value;
      if (this.rally) Object.assign(this.rally, { net: this.stage, best: 0, score: [0, 0] });
      for (const p of this.view === 'row' ? [] : this.hall.pupils) { p.net = this.stage; this.hall.L.use(p.i, this.stage); p.score = { balls: 0, on: 0, streak: 0 }; }
      this.words(); this.tally();
    });
    $('view').addEventListener('pointerdown', (e) => { if (!$('lab').hidden) this.poke(e.clientX, e.clientY); });
    let tall = innerWidth < innerHeight * 0.8;
    addEventListener('resize', () => { const now = innerWidth < innerHeight * 0.8; if (now !== tall && !$('lab').hidden) { if (this.view === 'row') this.arrange(); else this.cut = true; } tall = now; }); // a phone has been turned: another number of robots fits into the row
    this.panel = new Panel($('room'), this, files, facts);
    $('slow').onclick = () => { this.slowly(this.slow === 1); sound.click(); };
  }
  slowly(on) { this.slow = on ? 0.2 : 1; $('slow').setAttribute('aria-pressed', on); $('lab').classList.toggle('slow', on); this.star = null; this.cut = !!this.rally; }
  /** The control room has turned a knob. */
  change(set) {
    if (set.bits !== this.set.bits) facts.stages.forEach((_, n) => load(this.hall.L, this.files.nets, n, set.bits));
    this.set = set; this.hall.change(set); this.hall.pupils.forEach((p) => (p.score = { balls: 0, on: 0, streak: 0 })); this.tally();
  }
  link() { const url = new URL(location.href); url.search = '?lab=pro'; url.hash = changed(this.set).length ? new URLSearchParams({ lab: write(this.set) }).toString() : ''; return url.href; }
  age(stage) { const { steps } = facts.stages[stage]; return steps ? amount(steps) : 'no practice'; }
  /** The engineers' view, on top of the same lab. */
  pro(on = !this.panel.open) {
    this.panel.show(on); $('lab').classList.toggle('pro', on);
    if (on && this.view === 'row') document.querySelector('input[name=labview][value=one]').click(); else this.film.aim(this.shot(), 0, Infinity);
  }
  /** Who stands where: next to each other, everybody gets the same ball, or one alone. */
  arrange() {
    $('lab').dataset.view = this.view;
    this.rally = null; this.hall.beat = null; this.tails.fresh = true;
    if (this.view === 'rally') { // six of the best, one ball
      this.shown = []; this.star = null; this.left = 0;
      this.rally = new Rally(this.hall, this.stage, Math.floor(Math.random() * 1e6));
      this.rally.tell = (type) => { if (type === 'touch') this.left = this.rally.now; else this.hall.pupils.forEach((p) => (this.faces[p.i].goal = (p.i < 3 ? 0 : 1) === this.rally.won ? 1 : -0.6)); this.tally(); };
      this.hall.beat = () => this.rally.tick();
      this.words(); this.tally(); this.hall.advance(0); this.film.aim(this.shot(), 0, Infinity);
      return;
    }
    const all = facts.stages.length, row = this.view === 'row', n = row ? (innerWidth < innerHeight * 0.8 ? Math.min(3, all) : all) : 1, gap = Math.min(1.35, 5.4 / (n - 1 || 1));
    this.shown = row ? Array.from({ length: n }, (_, i) => Math.round((i * (all - 1)) / (n - 1 || 1))) : [this.stage];
    this.hall.seat(this.shown.map((net, i) => { const y = (i - (n - 1) / 2) * gap; return { x: SPOT[this.skill], y, yaw: -0.16 * y, net }; }));
    this.next = this.clock + 0.7; this.number = 0;
    this.words(); this.tally(); this.panel?.hills();
    this.hall.advance(0); // so that the camera finds them where they stand
    this.film.aim(this.shot(), 0, Infinity);
  }
  words() {
    const { skill, stage } = this, s = facts.stages[stage], e = s.exam[skill], last = facts.stages.length - 1;
    $('stagename').textContent = s.steps ? `After ${amount(s.steps)} steps` : 'Before the first step';
    if (!this.rally) $('exam').innerHTML = `<b>${share(e)}</b>on target<br>${e[1].toLocaleString('en')} of ${e[0].toLocaleString('en')} new balls`;
    this.tags.forEach((t, i) => { const p = this.shown?.[i], f = facts.stages[p]; t.hidden = this.view !== 'row' || !f; if (f) { t.firstChild.textContent = share(f.exam[skill]); t.lastChild.textContent = f.steps ? `after ${amount(f.steps)} steps` : 'no practice'; } });
    // How it went, exam by exam: the stages at equal distances, what lies between them in its place.
    const at = (steps) => { let i = 0; while (i < last - 1 && steps > facts.stages[i + 1].steps) i++; const a = facts.stages[i].steps, b = facts.stages[i + 1].steps; return ((i + clamp((steps - a) / (b - a), 0, 1)) / last) * 1000; };
    const team = this.view === 'rally', top = Math.max(1, ...facts.stages.map((f) => (f.rally ? f.rally.touches / f.rally.rallies : 0))), high = (p) => (team ? (p.rally ? p.rally.touches / p.rally.rallies / top : 0) : p[skill][1] / p[skill][0]);
    const list = facts.stages.map((f) => ({ steps: f.steps, rally: f.rally, ...f.exam })), points = (team ? list : (facts.curve ?? list)).map((p) => `${at(p.steps).toFixed(1)} ${(100 - 100 * high(p)).toFixed(2)}`);
    $('gauge').textContent = team ? 'Touches per rally, by practice' : 'Balls on target, by practice';
    document.querySelector('#curve .line').setAttribute('d', `M${points.join('L')}`); document.querySelector('#curve .under').setAttribute('d', `M0 100L${points.join('L')}L1000 100Z`);
    const dot = document.querySelector('#curve i'); dot.style.left = `${(100 * stage) / last}%`; dot.style.height = `${100 * high(list[stage])}%`;
  }
  /** Somebody clicks on a robot: that is a push, away from the hand. */
  poke(x, y) {
    let best = null, near = 0.14 * innerHeight;
    for (const p of this.hall.pupils) { const T = p.pose.T, c = this.project([T[45], T[46], T[47] + 0.1]), d = Math.hypot(c[0] - x, (c[1] - y) * 0.5); if (p.mode === 'live' && d < near) { near = d; best = [p, c]; } }
    if (!best) return;
    const [p, c] = best, m = this.world.camera.world.e, l = Math.hypot(m[8], m[9]), side = clamp((c[0] - x) / 40, -1, 1); // the camera's right and its back
    const f = [m[0] * side - m[8] / l, m[1] * side - m[9] / l], k = 170 / Math.hypot(...f);
    this.hall.push(p, f[0] * k, f[1] * k, 0, 0.12); this.faces[p.i].goal = -0.6;
    this.sound.wake(); this.sound.floor(6, 0);
  }
  hear(type, p, e) {
    const { sound } = this, pan = clamp(p.pose.T[0] * 0.12, -0.8, 0.8), only = this.view !== 'row' || p.i === this.hall.count - 1;
    if (!sound.ctx) return;
    if (type === 'touch') sound.hit(this.rally ? this.rally.by?.kind ?? 'pass' : this.skill, clamp(e / 900, 0.15, 1) * (only ? 1 : 0.4), pan);
    if (type === 'bounce' && only) sound.floor(e, pan);
    if (type === 'fall') sound.step_(pan, only ? 2.4 : 1.2);
    if (type === 'verdict') { this.faces[p.i].goal = e.good ? 1 : -0.7; const t = this.tags[p.i]; t.classList.remove('good', 'bad'); void t.offsetWidth; t.classList.add(e.good ? 'good' : 'bad'); this.tally(); if (e.good && only) sound.grade?.('perfect'); }
  }
  tally() {
    if (this.rally) {
      const { run, best, score } = this.rally, e = facts.stages[this.stage].rally;
      $('exam').innerHTML = `<b>${run}</b>${run === 1 ? 'touch' : 'touches'} in a row<br>best so far ${best}<br><i>Vermilion</i> ${score[0]} : ${score[1]} <i>Cobalt</i>`;
      $('now').innerHTML = e ? `<b>${mean(e)}</b> touches on average<br>in ${e.rallies.toLocaleString('en')} rallies of the exam` : '';
      return;
    }
    const p = this.hall.pupils[this.view === 'row' ? this.hall.count - 1 : 0].score;
    $('now').innerHTML = `<b>${p.on} of ${p.balls}</b> since you came in`;
  }
  shot() {
    const aspect = innerWidth / innerHeight, tall = aspect < 0.8, sway = Math.sin(this.clock * 0.1), high = this.skill === 'spike' || this.skill === 'serve';
    if (this.rally) {
      if (this.slow !== 1) return this.close(tall, aspect);
      // On a phone from behind the end line, otherwise the whole court from the side, next to the panel if that is open.
      if (tall) return { eye: [-11, sway * 0.6, 5.2], at: [0.2, 0, this.panel.open ? -2.6 : 0.2], fov: clamp((360 / Math.PI) * Math.atan(3.1 / 9.4 / aspect), 40, 70) };
      const a = -1.02 + sway * 0.14, far = 8.6, c = Math.cos(a), s = Math.sin(a), aside = this.panel.open ? 1.7 : 0;
      return { eye: [c * far, s * far * 0.8, 4.3], at: [-s * aside, c * aside, 0.35], fov: clamp((360 / Math.PI) * Math.atan((aside ? 5.8 : 4.4) / far / aspect), 34, 68) };
    }
    if (this.view === 'row') { // from the other side, over the net
      const x = SPOT[this.skill] + (high ? 0.9 : 0.4), all = (this.hall.count - 1) * 0.68 + 1.1, hidden = this.panel.open && !tall ? 392 / innerWidth : 0, wide = all / (1 - hidden), aside = wide * hidden, far = 4.9 - x; // next to the panel, not behind it
      return { eye: [4.9, sway * 0.7 + aside, 3.1], at: [x, sway * 0.15 + aside, high ? 1.02 : 0.86], fov: clamp((360 / Math.PI) * Math.atan(wide / far / Math.max(aspect, 0.5)), 26, 70) };
    }
    const [x, y] = this.hall.pupils[0].pose.T, a = 2.45 + sway * 0.2, half = tall && this.panel.open, far = half ? 6.4 : tall ? 4.7 : 3.9;
    return { eye: [x + 0.9 + Math.cos(a) * far, y - Math.sin(a) * far, 1.5], at: [x + (high ? 1 : 0.6), y * 0.6, half ? -0.9 : tall ? 0.7 : high ? 0.82 : 0.62], fov: tall ? 60 : 47 }; // the robot stands above the row of buttons
  }
  /** Slow motion comes with a camera next to whoever plays the ball. It stays until the ball has left, then looks at the next one, from the side where nobody is in the way. */
  close(tall, aspect) {
    const { rally } = this, open = this.panel.open, by = rally.by ?? { p: this.hall.pupils[rally.serving * 3], side: rally.serving, kind: 'serve' }; // before the ball is thrown: whoever serves
    if (!this.star || rally.now > this.left + 0.3) this.star = by;
    const { p, side, kind } = this.star, T = p.pose.T, ball = by.p.balls[0], m = side ? -1 : 1, low = kind === 'pass', flank = Math.abs(T[1]) < 0.5 ? this.flank ?? -1 : Math.sign(T[1]);
    this.cut ||= flank !== this.flank || side !== this.side; this.flank = flank; this.side = side; // cut to the other side of the net, do not fly through the post
    const eye = [T[0] - 1.1 * m, flank * Math.max(flank * T[1] + 2.6, 3.2), low ? 1 : 1.15], far = Math.hypot(T[0] - eye[0], T[1] - eye[1]), look = ball.live ? 0.1 : 0;
    const at = [T[0] + 0.3 * m, T[1], low ? 0.5 : 0.8].map((v, i) => v + clamp(ball.p[i] - v, -1.5, 1.5) * look), aside = open && !tall ? 0.62 : 0, dx = at[0] - eye[0], dy = at[1] - eye[1], d = Math.hypot(dx, dy);
    at[0] += (dy / d) * aside; at[1] -= (dx / d) * aside;
    if (tall) at[2] -= open ? 1.1 : 0.2;
    return { eye, at, fov: clamp((360 / Math.PI) * Math.atan(Math.max(1.3, (open && !tall ? 1.7 : 0.85) / aspect) / far), 24, 66) };
  }
  /** One picture. Returns how much time has passed in the gym. */
  frame(real) {
    this.pace += (this.slow - this.pace) * (1 - Math.exp(-real * 9));
    const dt = real * this.pace, { hall, actors } = this;
    this.clock += dt;
    if (!this.rally && this.clock > this.next) {
      const ready = hall.pupils.filter((p) => p.mode === 'live');
      if (ready.length) { this.number++; ready.forEach((p) => hall.throw(p, this.skill, this.number)); this.next = this.clock + PERIOD[this.skill]; }
    }
    hall.advance(dt);
    for (let i = 0; i < 8; i++) {
      const p = hall.pupils[i], f = this.faces[i];
      if (!p) { actors.hide(i); continue; }
      const ball = (this.rally?.by?.p ?? p).balls[0], T = p.pose.T, M = p.pose.R, b = 15 * 9, v = ball.live ? [0, 1, 2].map((k) => ball.p[k] - T[45 + k] - (k === 2 ? 0.42 : 0)) : [M[b] * 2, M[b + 3] * 2, 0], l = Math.hypot(...v) || 1, k = 1 - Math.exp(-dt * 14);
      f.gx += (clamp(((M[b + 1] * v[0] + M[b + 4] * v[1] + M[b + 7] * v[2]) / l) * 1.5, -1, 1) - f.gx) * k; f.gy += (clamp(((M[b + 2] * v[0] + M[b + 5] * v[1] + M[b + 8] * v[2]) / l) * 1.4, -1, 1) - f.gy) * k;
      f.goal *= Math.exp(-dt * 0.5); f.mood += (f.goal - f.mood) * (1 - Math.exp(-dt * 8));
      if ((f.blink -= dt) < 0) f.blink = 1.4 + Math.random() * 3.6;
      f.lids = f.blink < 0.13 ? Math.abs(f.blink / 0.065 - 1) : 1;
      actors.robot(i, p.pose, this.rally ? { team: i < 3 ? 0 : 1, number: (i % 3) + 1 } : { team: 0, number: i + 1 }, f);
    }
    for (let i = 0; i < actors.at.length; i++) { const q = hall.pupils[i >> 1]?.balls[i & 1]; actors.ball(i, q?.live ? q.p : [0, 0, -1], q?.q ?? [0, 0, 0, 1], [0, 0, 1, 0]); }
    const shot = this.shot();
    this.film.aim(shot, real, this.cut ? Infinity : 2.6); this.cut = false;
    this.panel.tick(hall);
    this.label();
    return dt;
  }
  label() {
    if (this.view === 'row') this.hall.pupils.forEach((p, i) => { const T = p.pose.T, [x, y] = this.project([p.spot.x * 0.6 + T[0] * 0.4, p.spot.y * 0.6 + T[1] * 0.4, 1.62]); this.tags[i].style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`; });
    else if (!this.rally) {
      const p = this.hall.pupils[0], mind = this.hall.mind[0], c = this.cells, image = (this.image ??= c.createImageData(64, 12));
      this.motors.forEach((m, j) => { const t = p.now[45 + j]; m.style.transform = `scaleY(${t.toFixed(3)})`; m.classList.toggle('hot', Math.abs(t) > 0.95); });
      for (let i = 0; i < 768; i++) { const a = clamp(Math.abs(mind[i]) * 0.55, 0, 1), k = i * 4; image.data[k] = 246; image.data[k + 1] = 190 + 40 * a; image.data[k + 2] = 120 + 88 * a; image.data[k + 3] = 26 + 229 * a * a; }
      c.putImageData(image, 0, 0);
    }
  }
  leave() { this.slowly(false); this.pace = 1; this.panel.show(false); $('lab').classList.remove('pro'); this.tags.forEach((t) => (t.hidden = true)); for (let i = 3; i < this.actors.at.length; i++) this.actors.ball(i, [0, 0, -1], [0, 0, 0, 1], [0, 0, 1, 0]); }
}

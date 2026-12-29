// A rally is a chain of touches. Each touch is planned backwards from a beat of the music: the flight is
// solved to arrive on the pulse, the robots are told when and where to meet it, and only the quality of
// the touch (the timing of a person, or the dice of the computer) decides how close to the plan it goes.
import { Ball, Flight, netCrossing, shoot } from './ball.js';
import { Brain, FORMATION, HIT, LEVELS, travel, turning } from './brain.js';
import { BEAT, FACE, HALF, NET, R, WIDE, inside, own, random, sideOf } from './court.js';
import { crowd } from './crowd.js';
import { bump } from '../motion/shape.js';
import { Player, TOSS } from '../motion/skills.js';
import { L_FOREARM, L_HAND, R_FOREARM, R_HAND } from '../rig.js';

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, u) => a + (b - a) * u;
/** Half the time the ball stays in contact, by kind of touch. */
const DWELL = { serve: 0.008, spike: 0.008, tip: 0.02, set: 0.045, pass: 0.02, dive: 0.02, over: 0.03, block: 0 };
// Flights are solved to these heights. Hands give way, so the ball turns round a little earlier than that:
// a quarter of the dwell times the change of velocity (see Ball.at).
export const PASS_Z = 0.64, DIVE_Z = 0.36, SET_Z = 1.35, JUMP_SET_Z = 1.6, HIT_Z = 1.87;
const LOW_Z = 0.44; // the deepest crouch that still brings the arms under a ball
const HANDS_Z = 1.02; // above this a ball is stopped with the palms, below it with the forearms
const turn = (kind, at, vin, vout) => at.map((k, i) => k + (DWELL[kind] / 4) * (vout[i] - (vin[i] ?? 0)));
const NUMBERS = [[1, 7, 10, 3], [2, 5, 9, 11]];
/** Seconds of real time around the perfect moment. */
export const WINDOWS = [['perfect', 0.05, 1], ['great', 0.1, 0.86], ['good', 0.17, 0.72]];
export const EARLIEST = 0.42;
const MASS = 0.26; // of the ball, in kg
const SHOULDER = 0.56; // between two robots that block together

export class Match {
  constructor(rig, { seed = 1, target = 7, user = 0, levels = [1, 1] } = {}) {
    this.rng = random(seed);
    this.target = target;
    this.user = user; // team played by a person, or null
    this.t = 0;
    this.queue = [];
    this.ears = [];
    this.balls = [new Ball(), new Ball(), new Ball()];
    this.current = 0;
    this.players = [];
    this.brains = levels.map((l, team) => new Brain(this, team, LEVELS[l]));
    this.score = [0, 0];
    this.order = [[0, 1, 2, 3], [4, 5, 6, 7]]; // player in each slot
    for (let team = 0; team < 2; team++) for (let k = 0; k < 4; k++) {
      const id = this.players.length;
      this.players.push({
        id, team, number: NUMBERS[team][k], task: null, free: 0, down: 0, slot: k,
        body: new Player(rig, { team, number: NUMBERS[team][k], left: k === 2, seed: id * 1.7 + 0.3 }),
        stats: { kills: 0, aces: 0, blocks: 0, digs: 0, sets: 0, errors: 0 },
      });
    }
    this.aim = { x: 2.8, y: 0 }; // where the person points, on the floor
    this.cue = null; // the next touch the person can time
    this.phase = 'idle';
    this.touches = this.made = 0;
    this.rally = 0; // times the ball crossed the net
    this.best = 0;
    this.beat0 = 0;
    this.gaze = { x: 0, y: 0, z: 1.2 };
    this.server = Math.floor(this.rng() * 2);
    this.history = [];
  }
  get ball() { return this.balls[this.current]; }
  team(k) { return this.players.filter((p) => p.team === k); }
  at(team, slot) { return this.players[this.order[team][slot]]; }
  on(fn) { this.ears.push(fn); }
  emit(type, data = {}) { for (const f of this.ears) f(type, data); }
  later(t, fn, tag = 'match') {
    const e = { t, fn, tag };
    let i = this.queue.length;
    while (i && this.queue[i - 1].t > t) i--;
    this.queue.splice(i, 0, e);
    return e;
  }
  cancel(tag) { this.queue = this.queue.filter((e) => e.tag !== tag); }
  /** First pulse (half beats) not earlier than t. */
  grid(t, step = BEAT / 2) { return this.beat0 + Math.ceil((t - this.beat0) / step - 1e-3) * step; }

  // -------------------------------------------------------------- time
  advance(dt) {
    const end = this.t + dt;
    while (this.t < end - 1e-9) {
      const next = Math.min(end, this.t + 1 / 120, this.queue.length ? Math.max(this.t, this.queue[0].t) : 1e9), h = next - this.t;
      if (h > 0) this.tick(h);
      this.t = next;
      while (this.queue.length && this.queue[0].t <= this.t + 1e-9) this.queue.shift().fn();
    }
  }
  tick(h) {
    const now = this.t + h;
    this.balls.forEach((b, i) => b.update(now, h, (type, e) => {
      if (type === 'bounce' && i === this.current && this.phase === 'rally' && !e.wall) this.landed(e.at);
      this.emit(type, { ...e, ball: i, live: i === this.current });
    }));
    const p = this.ball.p, g = this.gaze;
    g.x = p[0]; g.y = p[1]; g.z = p[2];
    crowd(this, now);
    for (const q of this.players) q.body.update(now, h, g);
    this.collide(now);
  }
  /** Balls bounce off robots: the ones that lie about, and the live one when somebody stands in its way. */
  collide(now) {
    for (const ball of this.balls) {
      const live = ball === this.ball && ball.mode === 'flight';
      if (ball.mode === 'held' || (live && this.phase !== 'rally') || (ball.mode === 'loose' && Math.hypot(...ball.v) < 0.05)) continue;
      for (const m of this.players) {
        // Whoever has just played the ball or is about to is touching it on purpose.
        if (live && ((m === this.shot.player && now - this.shot.t < 0.4) || (m === this.pending?.player && this.pending.t - now < 0.3) || now - this.shot.t < 0.05)) continue;
        const hit = bump(m.body, ball.p, R);
        if (!hit || hit.depth < (live ? 0.02 : 0)) continue;
        const { n, link, depth } = hit, lying = !live && ball.p[2] < R + 0.03 && Math.hypot(n[0], n[1]) > 1e-3;
        if (lying) { const l = Math.hypot(n[0], n[1]); n[0] /= l; n[1] /= l; n[2] = 0; } // a foot pushes a ball away, it does not dig it up
        const v = live ? ball.flight.velocity(now) : ball.v, b = m.body, rel = (v[0] - b.vx) * n[0] + (v[1] - b.vy) * n[1] + v[2] * n[2];
        if (rel > -0.05) continue;
        const dv = n.map((k) => -1.45 * rel * k);
        if (rel < -0.8) b.knock(link, ball.p, dv.map((k) => -k * MASS));
        if (live) { this.struck(m, now, v.map((k, i) => k + dv[i]), -rel); return; }
        for (let i = 0; i < 3; i++) { ball.p[i] += n[i] * depth; ball.v[i] += dv[i]; }
        ball.p[2] = Math.max(ball.p[2], R);
        ball.squeeze(now, dv, 0.012);
        if (rel < -0.6) this.emit('bounce', { at: [...ball.p], speed: -rel, wall: true, ball: this.balls.indexOf(ball), live: false });
      }
    }
  }
  /** The live ball hits somebody who did not mean to play it. It counts as a touch, and it can still be saved. */
  struck(m, now, v, speed) {
    const { ball, shot: from } = this, at = [...ball.at(now)], own = from.team === m.team, wall = !own && m.task?.kind === 'block'; // a block does not use up a touch
    const touches = wall ? 0 : (own ? this.touches : from.net && from.net.t <= now ? 0 : this.touches) + 1;
    this.cue = null;
    this.done = null;
    if (touches > 3) { ball.release(now); ball.v = v; this.point(1 - m.team, 'error', at); return; }
    const flight = new Flight(now, at, v, ball.flight.w.map((k) => k * 0.4));
    ball.launch(flight, 0);
    this.touches = this.made = touches;
    this.launched({ kind: 'body', style: 'body', player: m, team: m.team, t: now, at, flight, quality: 0.2, speed, from: from.kind === 'body' ? from.from : from, next: touches < 3 ? this.chase(m.team, flight, m) : null });
  }

  // -------------------------------------------------------------- between rallies
  start() { this.arrange(true); }
  /** Send everybody to their places; the server collects a ball. `cut`: put them there at once. */
  arrange(cut = false) {
    this.cancel('ball');
    this.cancel('match');
    this.phase = 'ready';
    this.touches = this.made = 0;
    this.rally = 0;
    this.cue = null;
    const s = this.server, server = this.at(s, 0);
    this.current = (this.current + 1) % this.balls.length;
    for (let team = 0; team < 2; team++) {
      this.formation(team, team === s ? 'serving' : 'receive', { cut, speed: 2.1 });
      for (let k = 0; k < 4; k++) { const p = this.at(team, k); p.slot = k; p.task = null; p.free = 0; }
    }
    const [x, y] = own(s, FORMATION.serving[0][0], this.serveY = clamp(this.rng.gauss() * 0.6, -1.3, 1.3));
    if (cut) server.body.place(x, y, FACE[s]);
    else server.body.move(x, y, { speed: 3.3, face: FACE[s] });
    const ready = () => {
      const b = server.body;
      if (Math.hypot(b.x - x, b.y - y) > 0.12 || Math.hypot(b.vx, b.vy) > 0.25) { this.later(this.t + 0.1, ready); return; }
      b.hold(FACE[s]);
      const from = [b.x, b.y];
      this.ball.hold((t) => [b.x + Math.cos(b.yaw) * 0.27, b.y + Math.sin(b.yaw) * 0.27, b.z + 0.27 + 0.01 * Math.sin(t * 1.9 + b.seed * 2.1)]);
      this.phase = 'serve';
      this.emit('ready', { team: s, player: server, from });
      if (this.user === s) {
        this.cue = { kind: 'toss', t: null, player: server };
        this.later(this.t + 9, () => this.toss());
      } else this.later(this.t + this.rng.range(0.6, 1.0), () => this.toss());
    };
    this.later(this.t + (cut ? 0.35 : 0.5), ready);
  }
  formation(team, name, { cut = false, speed = 2.4, face = null } = {}) {
    FORMATION[name].forEach(([a, b], k) => {
      const p = this.at(team, k), [x, y] = own(team, a, b), body = p.body;
      if (cut) body.place(x, y, FACE[team]);
      else if (this.idle(p)) body.move(x, y, { speed, face: face ?? FACE[team] });
      body.crouchGoal = name === 'receive' && k !== 2 ? 0.75 : name === 'serving' ? 0.1 : 0.45;
      body.guardGoal = name !== 'attack' && k > 0 && Math.abs(a) < 1 ? 1 : 0;
    });
  }
  idle(p) { return this.t >= p.free && (!p.task || p.task.done); }
  /** Give an order once the feet are back on the floor. */
  ground(p, fn) {
    const j = p.body.jump, up = Math.max(p.down ?? 0, j && !j.free && this.t > j.off - 0.1 ? j.land + 0.03 : 0);
    if (up > this.t + 1e-6) this.later(up, fn, 'ball'); else fn();
  }
  occupy(p, kind, t, until, more) {
    p.task = { kind, t, ...more };
    p.free = until;
    return p.task;
  }

  // -------------------------------------------------------------- serve
  toss() {
    if (this.phase !== 'serve') return;
    this.cancel('match');
    this.phase = 'toss';
    const s = this.server, p = this.at(s, 0), b = p.body;
    this.beat0 = this.t + 0.57;
    const t = this.beat0 + TOSS, start = { x: b.x, y: b.y }, at = [...own(s, HALF + 0.06, own(s, 0, b.y)[1] * 0.9), 1.9];
    this.plan = this.brains[s].serveTarget();
    const face = Math.atan2(-at[1] * 0.4 - at[1], -at[0] + (s ? -2 : 2)), n = [Math.cos(face) * 0.99, Math.sin(face) * 0.99, -0.12];
    const { ball } = b.serve({ t, at, face, n, start, speed: 8 });
    this.ball.hold(ball);
    this.occupy(p, 'serve', t, t + 0.75, { at });
    this.later(this.beat0, () => this.emit('toss', { player: p, at: this.ball.p }));
    this.cue = this.user === s ? { kind: 'serve', t, player: p, at } : null;
    this.pending = { kind: 'serve', player: p, t, at };
    this.later(t - 0.12, () => this.prepare(this.pending), 'ball');
    this.later(t - DWELL.serve, () => this.play(), 'ball');
  }

  // -------------------------------------------------------------- touches
  /** The person pressed. `scale` is how fast match time runs compared with the wall clock. */
  press(scale = 1) {
    const late = this.done?.cue, slack = WINDOWS[2][1] + 0.05;
    // The touch that has just been made has the first claim on a press.
    const c = late && !late.grade && (this.t - late.t) / scale < slack && this.phase === 'rally' ? late : this.cue;
    if (!c) return null;
    if (c.kind === 'toss') { this.toss(); return 'toss'; }
    if (c.grade) return null;
    const error = (this.t - c.t) / scale;
    if (error < -EARLIEST * (c.kind === 'block' ? 2 : 1)) return null;
    const hit = WINDOWS.find(([, w]) => Math.abs(error) <= w);
    c.grade = hit ? hit[0] : error < 0 ? 'early' : 'late';
    c.quality = hit ? hit[2] : 0.42;
    c.error = error;
    c.aim = { ...this.aim };
    if (c === late) this.replay(c);
    return c.grade;
  }
  /** A late press still counts: the touch is solved again with the better grade. */
  replay(c) {
    const { task } = this.done;
    this.emit('grade', { grade: c.grade, player: task.player, at: task.at, kind: task.kind, error: c.error });
    if (c.quality <= this.done.quality) return;
    this.play({ ...task, again: true });
  }
  /** Quality of the touch that is being made. */
  judge(task, hard = 0) {
    const { player: p, cue: c } = task;
    if (p.team !== this.user || !c) return this.brains[p.team].quality(hard);
    if (!c.grade) return clamp(0.55 + this.rng.gauss() * 0.08 - hard, 0.05, 1);
    return clamp(c.quality + this.rng.gauss() * 0.03 - hard * 0.75, 0.05, 1);
  }
  play(task = this.pending) {
    const { kind, player: p } = task;
    task.cue ??= this.cue && this.cue.player === p && this.cue.t === task.t ? this.cue : null;
    const f = { serve: this.playServe, pass: this.playPass, dive: this.playPass, set: this.playSet, spike: this.playSpike, over: this.playOver }[kind];
    this.made = task.again ? this.touches : this.touches + 1; // touches on this side, this one included
    const out = f.call(this, task), dwell = DWELL[out.style === 'tip' ? 'tip' : kind];
    if (task.again) this.ball.amend(out.flight, this.t);
    else {
      this.ball.launch(out.flight, dwell);
      this.done = { cue: task.cue, task, quality: out.quality };
      if (task.cue?.grade) this.emit('grade', { grade: task.cue.grade, player: p, at: task.at, kind, error: task.cue.error });
      this.touches = kind === 'serve' ? 3 : this.touches + 1;
    }
    this.done.quality = out.quality;
    this.phase = 'rally';
    if (this.cue === task.cue) this.cue = null;
    this.launched({ ...out, kind, player: p, team: p.team, t: task.t, at: task.at, again: task.again });
  }
  /** The ball is on a new path: note what will happen to it, and get everybody going. */
  launched(shot) {
    const { flight, team, again } = shot;
    this.cancel('ball');
    this.shot = shot;
    this.pending = null;
    if (!again) this.later(Math.max(shot.t, this.t), () => {
      const v = Math.hypot(...flight.v0);
      this.credit(shot);
      if (['pass', 'dive', 'set', 'over'].includes(shot.kind) && this.ball.last) this.recoil(shot.player.body, shot.at, this.ball.last.velocity(shot.t), flight.v0);
      this.emit('touch', { kind: shot.kind, style: shot.style, player: shot.player, team, at: this.ball.at(this.t), speed: v, quality: shot.quality, v: [...flight.v0] });
    }, 'touch');
    const net = netCrossing(flight), land = flight.falls(R, this.t);
    shot.net = net && net.t < land ? net : null;
    if (shot.net) {
      if (Math.abs(net.y) > WIDE && net.z < NET + 1.2) this.later(net.t, () => this.point(1 - team, 'antenna', flight.at(net.t)), 'ball');
      else if (net.z < NET + R * 0.55) this.later(net.t - 0.004, () => { this.ball.release(this.t); this.emit('net', { at: [0, net.y, net.z], speed: Math.abs(this.ball.v[0]), live: true, ball: this.current }); }, 'ball');
      else {
        this.later(net.t, () => this.crossed(team), 'ball');
        if (net.z < NET + R * 1.15) this.later(net.t, () => this.emit('net', { at: [0, net.y, NET], speed: 1, live: true, ball: this.current, tape: true }), 'ball');
        if (shot.kind === 'spike') {
          const t = flight.crosses(team ? 0.115 : -0.115), at = flight.at(t);
          this.later(t, () => this.blocked(shot), 'ball');
          for (const m of this.team(1 - team)) if (m.task?.kind === 'block' && m.body.jump && m.body.act?.name === 'block') {
            const off = at[1] - m.body.y, firm = m.team === this.user ? 0.75 : this.brains[m.team].level.block;
            if (Math.abs(off) > 0.2 || at[2] > 2.02) continue;
            // The cleaner the hit, the harder it is to read: the hands close on the ball, or a hand's width beside it.
            const read = this.rng() < clamp(firm + 0.35 - (shot.quality - 0.6) * 1.1, 0.05, 1), miss = read ? 0 : (Math.sign(off) || 1) * this.rng.range(0.17, 0.31);
            m.body.act.t = t;
            m.body.act.hands = m.body.wall({ at: [at[0], at[1] - miss, at[2]], n: [team ? 0.94 : -0.94, 0, -0.34] });
          }
        }
      }
    }
    this.later(land, () => { this.ball.release(this.t); this.landed(flight.at(land)); }, 'ball');
    shot.land = flight.at(land);
    shot.landing = land;
    if (shot.next) this.assign(shot.next);
    else if (!shot.net || net.z >= NET + R * 0.55) this.receive(shot);
    this.tactics(shot);
  }
  /** The ball pushes back: its change of momentum goes into the arms, half into each. */
  recoil(body, at, vin, vout) {
    const J = vin.map((v, i) => (v - vout[i]) * MASS * 0.5);
    for (const link of ['set', 'fend'].includes(body.act?.name) ? [L_HAND, R_HAND] : [L_FOREARM, R_FOREARM]) body.knock(link, at, J);
  }
  credit({ kind, player }) {
    if (kind === 'set') player.stats.sets++;
    if (kind === 'pass' || kind === 'dive') player.stats.digs++;
  }
  crossed(team) {
    this.touches = this.made = 0;
    this.rally++;
    this.emit('crossed', { team, rally: this.rally });
  }
  /** Somebody will touch the ball at time t: start the motion and remember to solve the touch. */
  assign({ kind, player, t, at, order, more }) {
    const task = this.occupy(player, kind, t, t + 0.35, { player, at, ...more });
    this.pending = task;
    order?.(task);
    const reads = this.shot.kind === 'spike' || this.shot.kind === 'serve';
    if (player.team === this.user) {
      const name = { pass: 'pass', dive: 'pass', set: 'set', spike: 'spike', over: 'pass' }[kind];
      this.cue = { kind: name, t, player, at, dive: kind === 'dive', reads, options: more?.options };
    } else if (!(this.cue?.kind === 'block')) this.cue = null;
    if (kind === 'spike') this.later(t - 0.12, () => this.prepare(task), 'ball');
    this.later(t - DWELL[kind], () => this.play(task), 'ball');
  }

  // ---- serve
  playServe(task) {
    const { player: p, at, t } = task, q = this.judge(task), person = p.team === this.user;
    const [ax, ay] = person ? this.aimed(task.cue, 0.2) : this.plan;
    const err = (1 - q) * 0.62, x = ax + this.rng.gauss() * err, y = ay + this.rng.gauss() * err * 0.8;
    const beats = q > 0.93 ? 1.5 : q > 0.45 ? 2 : 2.5;
    const out = this.drive({ t, at, x, y, beats, quality: q, spin: q > 0.8 ? 42 : 24, fault: q < 0.3 ? 0.4 : q < 0.5 ? 0.06 : 0 });
    this.swing(p, 'serve', at, t, out.flight.v0);
    return out;
  }
  /** Where the person points, kept inside the other court. */
  aimed(cue, margin) {
    const a = cue?.aim ?? this.aim, s = this.user ? -1 : 1;
    return [s * clamp(a.x * s, 0.7, HALF - margin), clamp(a.y, margin - WIDE, WIDE - margin)];
  }
  /**
   * Hit over the net so that the ball would land at (x, y): the fastest flight that clears the tape and
   * comes down to a digger's arms on the pulse, `beats` after the hit or as soon as possible after that.
   */
  drive({ t, at, x, y, beats, quality, spin = 30, fault = 0, margin = 0.03, top = 6, style, dry }) {
    let z = PASS_Z;
    if (fault && this.rng() < fault) { // into the net or long
      if (this.rng() < 0.55) { margin = -9; beats = Math.max(0.75, beats - 0.75); x *= 0.45; }
      else { x += Math.sign(x) * 1.6; }
    }
    const dx = x - at[0], dy = y - at[1], l = Math.hypot(dx, dy) || 1, w = [(-dy / l) * spin, (dx / l) * spin, dry ? 0 : this.rng.gauss() * 6];
    let flight, end;
    for (let b = beats; ; b += beats < 1 ? 0.25 : 0.5) {
      end = t + b * BEAT;
      let more = 0.1; // from there to the floor
      for (let i = 0; i < 3; i++) {
        flight = shoot(t, at, [x, y, R], b * BEAT + more, w);
        more = clamp(flight.falls(R) - (flight.falls(z) ?? end), 0.02, 0.3);
      }
      const c = netCrossing(flight);
      if (b >= top || !c || c.z > NET + R + margin) break;
    }
    return { flight, quality, x, y, end, style };
  }

  // ---- first touch
  playPass(task) {
    const { player: p, at, t, hard = 0, kind } = task, q = this.judge(task, hard), team = p.team, { rng } = this;
    if (q < 0.16) { // off the arms and away
      const a = rng.range(-1, 1), s = team ? 1 : -1, v = [s * rng.range(-0.5, 2.6), a * 3.2, rng.range(3.4, 5)];
      const flight = new Flight(t, at, v, [rng.gauss() * 9, rng.gauss() * 9, 0]);
      return { flight, quality: q, next: this.chase(team, flight, p) };
    }
    const err = (1 - q) * (1 - q) * 1.5, [gx, gy] = [0.68, -0.12];
    const spot = [clamp(gx + Math.abs(rng.gauss()) * err * 0.9 + rng.gauss() * err * 0.25, 0.42, 3.6), clamp(gy + rng.gauss() * err, -2.2, 2.2)];
    return this.second(task, spot, q, kind === 'dive' ? 2.5 : q > 0.45 ? 2 : 2.5);
  }
  /** Find who plays the second ball, and send it to a height they can reach on a beat. */
  second({ player: p, at, t }, spot, q, beats) {
    const team = p.team, w = [this.rng.gauss() * 4, this.rng.gauss() * 4, this.rng.gauss() * 3];
    const main = this.at(team, 2) === p ? this.at(team, 1) : this.at(team, 2);
    const [x, y] = own(team, ...spot), good = q > 0.74 && spot[0] < 1.2;
    let best = null;
    for (let b = beats; b <= 3.5 && !best; b += 0.5) {
      const end = this.grid(t + b * BEAT - 0.06);
      for (const z of [good ? JUMP_SET_Z : SET_Z, PASS_Z]) {
        for (const m of [main, ...this.team(team).filter((o) => o !== p && o !== main)]) {
          const face = this.setFace(team), rx = x - Math.cos(face) * (z === PASS_Z ? 0.4 : 0.15), ry = y - Math.sin(face) * (z === PASS_Z ? 0.4 : 0.15);
          const spare = end - Math.max(this.t, m.free) - travel(m.body, rx, ry) - (z === JUMP_SET_Z ? 0.3 : 0.06);
          if (spare > 0) { best = { m, z, end }; break; }
        }
        if (best) break;
      }
    }
    const { m, z, end } = best ?? { m: main, z: SET_Z, end: this.grid(t + 3 * BEAT) };
    const flight = shoot(t, at, [x, y, z], end - t, w);
    return { flight, quality: q, next: this.toSet(m, end, [x, y, z], flight, q, p) };
  }
  setFace(team) { return FACE[team] + (Math.PI / 2) * 0.86; } // along the net, towards the own left side
  toSet(m, t, at, flight, q, passer) {
    const team = m.team, far = Math.abs(at[0]) > 2.1 || at[2] < 1, slots = [3, 1, 0].filter((k) => this.at(team, k) !== m && !(k === 0 && (far || q < 0.5)));
    // A passer who is still getting up is no hitter.
    const options = slots.filter((k) => this.at(team, k).free < t - 0.25 || this.at(team, k) === passer && q > 0.3);
    return {
      kind: this.made >= 2 || (at[2] < 1 && !options.length) ? 'over' : 'set', player: m, t, at,
      more: { options: options.length ? options : slots, pass: q, low: at[2] < 1 },
      order: (task) => {
        const ball = (k) => this.ball.at(k), face = this.setFace(team), v = flight.velocity(t);
        task.touch = turn('set', at, v, [0, 0, 5]);
        this.ground(m, () => { if (at[2] < 1) m.body.pass({ t, at: task.touch, n: [Math.cos(face) * 0.25, Math.sin(face) * 0.25, 0.94], face, ball });
        else m.body.set({ t, at: task.touch, to: [Math.cos(face) * 0.2, Math.sin(face) * 0.2, 0.96], face, ball }); });
      },
    };
  }
  /** A ball that flew off somewhere: can anybody still get to it? */
  chase(team, flight, by) {
    let best = null;
    for (const z of [PASS_Z, DIVE_Z]) {
      const t = flight.falls(z);
      if (t === null) continue;
      const at = flight.at(t);
      if (Math.abs(at[0]) > 8.5 || Math.abs(at[1]) > 5.6 || sideOf(at[0]) !== team || Math.abs(at[0]) < 0.4) continue;
      for (const m of this.team(team)) {
        if (m === by) continue;
        const a = Math.atan2(at[1] - m.body.y, at[0] - m.body.x), gap = z === DIVE_Z ? 1.25 : 0.42;
        const spare = t - Math.max(this.t + 0.08, m.free) - Math.max(travel(m.body, at[0] - Math.cos(a) * gap, at[1] - Math.sin(a) * gap), turning(m.body, a));
        if (spare > 0 && (!best || spare > best.spare)) best = { m, t, at, spare, dive: z === DIVE_Z, a };
      }
      if (best) break;
    }
    if (!best) return null;
    const { m, t, at, dive, a } = best;
    return {
      kind: this.made >= 2 ? 'over' : 'pass', player: m, t, at, more: { hard: 0.12, saved: true },
      order: (task) => { if (dive && task.kind === 'pass') task.kind = 'dive'; this.ground(m, () => this.meet(m, t, at, dive, a, flight.velocity(t))); },
    };
  }

  // ---- second touch
  playSet(task) {
    const { player: p, at, t, options, pass, low } = task, team = p.team, brain = this.brains[team], person = team === this.user;
    const far = Math.abs(at[0]) > 2.1, q = clamp(this.judge(task) - (low ? 0.16 : 0) - (far ? 0.08 : 0), 0.05, 1);
    if (!options.length) return this.playOver(task);
    const slot = person ? this.pointed(options, task.cue) : brain.setChoice(options, pass);
    const m = this.at(team, slot), [hx, hy] = HIT[slot], err = (1 - q) * 0.42, { rng } = this;
    const spot = [clamp(hx + rng.gauss() * err * 0.6 + (far ? 0.12 : 0), 0.44, 2.2), clamp(hy + rng.gauss() * err, -2.35, 2.35)];
    const [x, y] = own(team, ...spot), goal = [x, y, HIT_Z - (1 - q) * 0.05];
    const quick = pass > 0.8 && q > 0.8 && !low && slot !== 0 ? 1.5 : slot === 0 && q > 0.6 ? 1.5 : 2;
    const need = Math.max(0.62, travel(m.body, x + (team ? 1 : -1) * 0.5, y) + 0.3, m.free - t + 0.6);
    const end = this.grid(t + Math.max((far || low ? 2.5 : quick) * BEAT - 0.03, need));
    const flight = shoot(t, at, goal, end - t, [rng.gauss() * 2, rng.gauss() * 2, 0]);
    const s = team ? -1 : 1, face = FACE[team] + s * clamp(-y * 0.12, -0.3, 0.3);
    task.chosen = slot;
    return {
      flight, quality: q, slot,
      next: {
        kind: 'spike', player: m, t: end, at: goal, more: { set: q, slot, hard: (1 - q) * 0.28 },
        order: (hit) => {
          const n = [Math.cos(face) * 0.95, Math.sin(face) * 0.95, -0.3];
          this.ground(m, () => {
            const o = m.body.spike({ t: end, at: goal, face, n, speed: 7, glide: 1.0 });
            hit.off = o.off; m.free = o.land + 0.3; hit.face = face;
          });
        },
      },
    };
  }
  /** Which hitter the person is pointing at. */
  pointed(options, cue) {
    const [, y] = own(this.user, 0, (cue?.aim ?? this.aim).y);
    return options.reduce((a, b) => (Math.abs(HIT[a][1] - y) <= Math.abs(HIT[b][1] - y) ? a : b));
  }

  // ---- third touch
  /** The flight a clean hit would take right now: the hand turns that way in time, and the screen can draw it. */
  preview(task) {
    const { player: p, at, t, kind } = task, person = p.team === this.user;
    let x, y, style = 'hit';
    if (kind === 'serve') [x, y] = person ? this.aimed(null, 0.2) : this.plan;
    else if (person) { [x, y] = this.aimed(null, 0.12); style = Math.abs(x) < 1.65 ? 'tip' : 'hit'; }
    else ({ x, y, style } = task.choice ??= this.brains[p.team].attackChoice(at));
    const { flight } = this.drive({ t, at, x, y, quality: 0.8, spin: 0, fault: 0, dry: true,
      ...(kind === 'serve' ? { beats: 2 } : style === 'tip' ? { beats: 1.5, margin: 0.42, top: 3 } : { beats: 1 }) });
    return { flight, x, y, style };
  }
  prepare(task) {
    if (task.player.body.act?.name !== task.kind) return;
    this.swing(task.player, task.kind, task.at, task.t, this.preview(task).flight.v0);
  }
  playSpike(task) {
    const { player: p, at, t, hard } = task, team = p.team, person = team === this.user, q = this.judge(task, hard), { rng } = this;
    let x, y, style;
    if (person) {
      [x, y] = this.aimed(task.cue, 0.12);
      style = Math.abs(x) < 1.65 ? 'tip' : 'hit';
    } else {
      ({ x, y, style } = task.choice ??= this.brains[team].attackChoice(at));
    }
    const err = (1 - q) * 0.5;
    x += rng.gauss() * err * 0.8; y += rng.gauss() * err * 0.8;
    x = Math.sign(-at[0]) * Math.max(0.6, Math.abs(x));
    const out = style === 'tip' ? this.drive({ t, at, x, y, beats: 1.5, quality: q, spin: 4, margin: 0.42, style, top: 3 })
      : this.drive({ t, at, x, y, beats: q > 0.9 ? 0.75 : q > 0.42 ? 1 : 1.5, quality: q, spin: 38, fault: q < 0.32 ? 0.45 : q < 0.5 ? 0.08 : 0, style });
    this.swing(p, 'spike', at, t, out.flight.v0);
    return out;
  }
  /** Turn the palm the way the ball is going to leave. */
  swing(p, kind, at, t, v) {
    const l = Math.hypot(...v), w = this.ball.mode === 'flight' ? this.ball.flight.velocity(t) : [0, 0, -5];
    p.body.aim(v.map((k) => k / l), Math.min(8, l * 0.7), turn(kind, at, w, v));
  }
  /** Nobody to hit: send it back high and deep. */
  playOver(task) {
    const { at, t, player } = task, q = this.judge(task, 0.1), person = player.team === this.user;
    const [x, y] = person ? this.aimed(task.cue, 0.3) : own(1 - player.team, this.rng.range(2.6, 4), this.rng.range(-1.8, 1.8));
    return this.drive({ t, at, x: x + this.rng.gauss() * (1 - q) * 0.6, y: y + this.rng.gauss() * (1 - q) * 0.6, beats: 3, quality: q, spin: 3, margin: 0.35, style: 'free' });
  }

  // -------------------------------------------------------------- defence
  /** The ball is coming over the net: who digs it, standing, flying or with the arms thrown up at the last moment? */
  receive(shot) {
    const team = 1 - shot.team, { flight } = shot, brain = this.brains[team], person = team === this.user;
    if (!shot.net && sideOf(shot.land[0]) === shot.team) { this.despair(shot.team, shot); return; } // it stays over there
    const out = !inside(shot.land[0], shot.land[1]);
    if (out && brain.leaves(shot.land[0], shot.land[1])) { this.emit('leave', { team }); return; }
    const reads = shot.kind === 'spike' ? 0.13 - brain.level.read * 0.6 : 0.1, from = this.t + (person ? 0.05 : Math.max(0, reads)), speed = Math.hypot(...flight.v0);
    let best = null;
    const look = (z, how) => {
      const t = flight.falls(z, Math.max(this.t, shot.net?.t ?? this.t)), dive = how === 'dive';
      if (t === null) return;
      const at = flight.at(t), v = flight.velocity(t);
      if (sideOf(at[0]) !== team || Math.abs(at[0]) < 0.34) return;
      for (const m of this.team(team)) {
        const a = Math.atan2(at[1] - m.body.y, at[0] - m.body.x), d = Math.hypot(at[0] - m.body.x, at[1] - m.body.y);
        if (dive && d < 0.75) continue; // right in front of the feet: nothing to fly for
        const face = dive ? a : this.passFace(team, v, at), gap = dive ? 0.78 : z > HANDS_Z ? 0.3 : 0.42;
        const x = at[0] - Math.cos(face) * gap, y = at[1] - Math.sin(face) * gap, start = Math.max(from, m.free);
        const spare = t - start - (dive ? Math.max(0.24, Math.hypot(x - m.body.x, y - m.body.y) / 3.5 + 0.03, turning(m.body, face)) : how === 'pass' ? travel(m.body, x, y) * 0.86 : how === 'low' ? Math.max(0.22, travel(m.body, x, y) * 0.86) : Math.max(0.17, travel(m.body, x, y) * 0.86, turning(m.body, face)));
        if (spare > 0 && (!best || spare > best.spare)) best = { m, t, at, v, spare, dive, face, d, how };
      }
    };
    look(PASS_Z, 'pass');
    if (!best) look(LOW_Z, 'low');
    if (!best) look(DIVE_Z, 'dive');
    if (!best) for (const z of [0.8, 0.95, 1.1, 1.25, 1.4]) look(z, 'reflex'); // too late to get under it, but it comes right at somebody
    if (!best) { this.despair(team, shot); return; }
    const { m, t, at, v, spare, dive, face, d, how } = best;
    // Fast balls, long runs and late starts are harder to control.
    const hard = clamp((speed - 9) * 0.035, 0, 0.22) + (dive ? 0.16 : how === 'reflex' ? 0.34 : how === 'low' ? 0.1 : clamp(d - 0.7, 0, 1.2) * 0.12) + clamp(0.08 - spare, 0, 0.08) * 1.5;
    this.assign({
      kind: dive ? 'dive' : 'pass', player: m, t, at, more: { hard, v, how },
      order: (task) => {
        const go = () => { if (m.task === task) this.meet(m, t, at, dive, face, v); };
        if (from > this.t + 1e-6) this.later(from, () => this.ground(m, go), 'ball'); else this.ground(m, go);
        if (dive) m.free = t + 1.45;
      },
    });
  }
  passFace(team, v, at) {
    const l = Math.hypot(v[0], v[1]) || 1, [tx, ty] = own(team, 0.7, 0), dx = tx - at[0], dy = ty - at[1], d = Math.hypot(dx, dy) || 1;
    return Math.atan2((-v[1] / l) * 0.65 + (dy / d) * 0.35, (-v[0] / l) * 0.65 + (dx / d) * 0.35);
  }
  meet(m, t, at, dive, face, v) {
    const ball = (k) => this.ball.at(k), [tx, ty] = own(m.team, 0.7, 0), T = 2 * BEAT;
    const out = [(tx - at[0]) / T, (ty - at[1]) / T, (SET_Z - at[2]) / T + 4.905 * T], n = out.map((k, i) => k - (v[i] ?? 0)), l = Math.hypot(...n); // the push goes along the normal
    const unit = n.map((k) => k / l), touch = turn('pass', at, v, out);
    if (m.task) m.task.touch = touch;
    if (dive) { m.body.dive({ t, at: touch, n: unit, face, ball }); m.free = t + 1.45; m.down = t + 1.2; }
    else if (at[2] > HANDS_Z) m.body.fend({ t, at: touch, n: unit, face });
    else m.body.pass({ t, at: touch, n: unit, face, ball, v });
  }
  /** Nobody can make it. The closest one tries anyway. */
  despair(team, shot) {
    // It flies right at somebody, faster than arms can move: they come up all the same, and the ball hits what it hits.
    for (const m of this.team(team)) for (let t = this.t + 0.08; m !== shot.player && m.free <= this.t && t < shot.landing; t += 0.02) {
      const at = shot.flight.at(t);
      if (at[2] > 1.4 || Math.hypot(at[0] - m.body.x, at[1] - m.body.y) > 0.36) continue;
      const v = shot.flight.velocity(t);
      this.occupy(m, 'try', t, t + 0.35);
      this.meet(m, Math.max(t, this.t + 0.16), at, false, this.passFace(team, v, at), v);
      return;
    }
    const t = shot.flight.falls(DIVE_Z, this.t);
    if (t === null || shot.kind === 'serve' && this.rng() < 0.4) return;
    const at = shot.flight.at(t);
    let best = null, near = 2.6;
    for (const m of this.team(team)) {
      const d = Math.hypot(m.body.x - at[0], m.body.y - at[1]);
      if (m !== shot.player && m.free < this.t && d < near && d > 0.8) { near = d; best = m; }
    }
    if (!best) return;
    const a = Math.atan2(at[1] - best.body.y, at[0] - best.body.x), reach = Math.min(near, 1.5), q = [best.body.x + Math.cos(a) * reach, best.body.y + Math.sin(a) * reach, 0.3];
    this.later(this.t + 0.1, () => {
      if (best.body.jump && !best.body.jump.free) return;
      best.body.dive({ t: Math.max(t, this.t + 0.3), at: q, n: [0, 0, 1], face: a, ball: () => q });
      best.free = t + 1.5; best.down = t + 1.2;
      best.task = { kind: 'try', t };
    }, 'ball');
  }

  /** Does the hit meet hands? Decided by where the palms really are. */
  blocked(shot) {
    const p = this.ball.at(this.t), v = shot.flight.velocity(this.t);
    let hit = null;
    for (const m of this.team(1 - shot.team)) {
      const j = m.body.jump;
      if (m.task?.kind !== 'block' || !j || this.t < j.off || this.t > j.land) continue;
      for (const link of [L_HAND, R_HAND]) {
        // Hand and forearm as a capsule in the plane of the net.
        const a = m.body.pose.point(link, -0.12, 0, 0), b = m.body.pose.point(link, 0.17, 0, 0);
        const dy = b[1] - a[1], dz = b[2] - a[2], u = clamp(((p[1] - a[1]) * dy + (p[2] - a[2]) * dz) / (dy * dy + dz * dz + 1e-9), 0, 1);
        const oy = p[1] - (a[1] + dy * u), oz = p[2] - (a[2] + dz * u), d = Math.hypot(oy, oz);
        if (d < R + 0.05 && (!hit || d < hit.d)) hit = { m, d, oy, oz, link };
      }
    }
    if (!hit) return;
    const { m, d, oy, oz } = hit, k = clamp(d / (R + 0.05), 0, 1), { rng } = this, dir = shot.team ? 1 : -1; // dir: back towards the hitter
    const person = m.team === this.user, c = m.task.cue, firm = person ? (c?.grade ? c.quality : 0.55) : this.brains[m.team].level.block;
    let flight, kind;
    if (k < 0.32 + firm * 0.42 && oz < 0.1) { // square on the palms: straight back down
      kind = 'stuff';
      const T = this.grid(this.t + rng.range(0.3, 0.42)) - this.t, x = dir * rng.range(0.7, 1.9), y = p[1] + rng.gauss() * 0.5;
      flight = shoot(this.t, p, [x, y, 0.3], T, [0, -dir * 14, 0]);
    } else if (Math.abs(oy) > oz + 0.02 && k > 0.55 && Math.abs(p[1]) > 1.15 && Math.sign(oy) === Math.sign(p[1]) && rng() < 0.7) { // off the outside hand
      kind = 'tool';
      flight = new Flight(this.t, p, [v[0] * 0.45, Math.sign(p[1]) * rng.range(2.6, 4.2), rng.range(0.5, 2)], [0, 0, 20 * Math.sign(p[1])]);
    } else { // fingertips: slowed down, up and playable
      kind = 'soft';
      const end = this.grid(this.t + 1.75 * BEAT), x = -dir * rng.range(1.9, 3.7), y = clamp(p[1] + v[1] * 0.25 + rng.gauss() * 0.6, -2.3, 2.3);
      flight = shoot(this.t, p, [x, y, PASS_Z], end - this.t, [0, dir * 9, 0]);
    }
    this.ball.launch(flight, 0);
    m.body.knock(hit.link, p, v.map((k, i) => (k - flight.v0[i]) * MASS));
    this.touches = this.made = 0;
    if (kind === 'stuff') m.task.stuff = true;
    this.emit('touch', { kind: 'block', style: kind, player: m, team: m.team, at: [...p], speed: Math.hypot(...v), quality: 1 - k, v: [...flight.v0] });
    if (person && c?.grade) this.emit('grade', { grade: c.grade, player: m, at: p, kind: 'block', error: c.error });
    const touch = { kind: 'block', style: kind, player: m, team: m.team, flight, quality: 1 - k, t: this.t, at: [...p], again: true };
    this.rebound(touch, shot);
  }
  rebound(touch, shot) {
    const { flight, style } = touch;
    this.cancel('ball');
    this.shot = touch;
    this.pending = null;
    const land = flight.falls(R, this.t);
    touch.land = flight.at(land);
    touch.landing = land;
    const back = sideOf(touch.land[0]);
    this.later(land, () => { this.ball.release(this.t); this.landed(flight.at(land)); }, 'ball');
    if (back !== touch.team) this.touches = 0;
    else if (style !== 'stuff') this.later(flight.crosses(touch.team ? 0.01 : -0.01) ?? this.t, () => this.crossed(shot.team), 'ball');
    // From here it is an ordinary ball coming over the net (or falling on the hitter's side).
    if (style === 'tool') this.despair(back, touch);
    else this.receive({ ...touch, team: 1 - back, kind: 'rebound' });
    this.tactics({ ...touch, kind: 'rebound', team: 1 - back });
  }

  // -------------------------------------------------------------- where everybody goes
  tactics(shot) {
    const { team, kind, next } = shot, other = 1 - team;
    if (kind === 'serve' || kind === 'spike' || kind === 'over' || kind === 'rebound') {
      this.later(this.t + 0.12, () => this.formation(team, 'base'), 'ball');
      return;
    }
    if (kind === 'pass' || kind === 'dive') { // hitters open up, the other side gets ready to block
      const t = next?.t ?? this.t + 1;
      for (const k of [0, 1, 3]) {
        const p = this.at(team, k), go = () => {
          if (!this.idle(p) || p === next?.player) return;
          const [x, y] = own(team, ...FORMATION.attack[k]);
          p.body.crouchGoal = 0.3; p.body.guardGoal = 0;
          p.body.move(x, y, { t: Math.max(t - 0.25, this.t + 0.4), face: FACE[team] });
        };
        if (this.idle(p)) go(); else this.later(p.free + 0.02, go, 'ball');
      }
      this.formation(other, 'base');
      return;
    }
    if (kind === 'set') {
      const hitter = next.player, y = next.at[1], hit = next.t;
      // Attackers without the ball run a step to pretend, then cover the hitter against a rebound.
      for (const k of [0, 1, 2, 3]) {
        const p = this.at(team, k);
        if (p === hitter) continue;
        const cover = () => {
          if (!this.idle(p)) return;
          const side = p.body.y > y ? 1 : -1, back = k === 0 ? 2.6 : 1.7, [cx] = own(team, back, 0);
          p.body.crouchGoal = 0.8; p.body.guardGoal = 0;
          p.body.move(cx, clamp(y + side * (k === 0 ? 0.5 : 1.0), -2.2, 2.2), { speed: 2.4, face: Math.atan2(y - p.body.y, next.at[0] - p.body.x) });
        };
        this.later(Math.max(this.t + (k === 2 ? 0.35 : 0.1), p.free + 0.01), cover, 'ball');
      }
      this.defend(other, next);
    }
  }
  /** Two at the net in front of the hitter if they get there, the rest behind them. */
  defend(team, hit) {
    const brain = this.brains[team], person = team === this.user, { rng } = this, [ax, ay] = hit.at, deep = Math.abs(ax) > 1.2;
    const front = [1, 2, 3].map((k) => this.at(team, k)).filter((p) => p.free < hit.t - 0.5).sort((a, b) => Math.abs(a.body.y - ay) - Math.abs(b.body.y - ay));
    const slow = person ? 0.08 : 0.24 - brain.level.read, crew = [];
    const inward = -Math.sign(ay || 1);
    front.slice(0, 2).forEach((p, i) => {
      // The second one closes the block from the side it stands on, shoulder to shoulder with the first.
      const side = i && crew.length ? Math.sign(p.body.y - crew[0].p.body.y) || inward : 0;
      const y = side ? crew[0].y + side * SHOULDER : clamp(ay + inward * 0.1 + (person ? 0 : rng.gauss() * (0.24 - brain.level.block * 0.2)), -2.3, 2.3);
      if (i && (rng() > 0.35 + brain.level.block * 0.6 || deep)) return;
      if (this.t + slow + travel(p.body, p.body.x, y) * 0.9 > hit.t - 0.12) return;
      crew.push({ p, y, side });
    });
    const flight = deep ? 0.16 : 0.07, t = hit.t + flight; // the ball reaches the net a little after the hit
    crew.forEach(({ p, y, side }, i) => {
      const task = this.occupy(p, 'block', t, t + 0.55, { y, at: [ax, ay, HIT_Z] });
      const [bx] = own(team, 0.42, 0), [hands] = own(team, 0.03, 0);
      p.body.guardGoal = 1; p.body.crouchGoal = 0.2;
      this.later(this.t + slow, () => { if (p.task === task) p.body.move(bx, y, { t: hit.t - 0.3, face: FACE[team] }); }, 'ball');
      const jump = () => {
        if (p.task !== task) return;
        const c = task.cue, y1 = c?.aim ? clamp(clamp(c.aim.y, -2.4, 2.4) + side * SHOULDER, p.body.y - 0.5, p.body.y + 0.5) : task.y;
        const off = person && c?.grade === 'early' ? -0.13 : person && !c?.grade ? 0.04 : 0;
        const o = p.body.block({ t: t + off, x: hands, y: y1, face: FACE[team], reach: 1.86 });
        task.y = p.body.goal.y; p.free = o.land + 0.25;
      };
      if (person && i === 0) task.lead = true;
      this.later(t - 0.45, jump, 'jump');
    });
    if (person && crew.length) {
      this.cue = { kind: 'block', t: hit.t, player: crew[0].p, at: [own(team, 0.03, 0)[0], ay, 1.86], crew: crew.map((c) => c.p) };
      for (const { p } of crew) p.task.cue = this.cue;
    }
    // Behind the block: one covers tips and the sharp angle, the deepest one reads the long ball.
    const rest = [0, 1, 2, 3].map((k) => this.at(team, k)).filter((p) => !crew.some((c) => c.p === p));
    const [, hy] = own(team, 0, ay), s = Math.sign(hy || 1), spots = rest.length > 2 ? [[3.35, s * -0.2], [2.1, -s * 1.55], [2.0, s * 1.5]] : [[3.3, s * 0.35], [2.2, -s * 1.35]];
    rest.sort((a, b) => Math.abs(b.body.x) - Math.abs(a.body.x));
    rest.forEach((p, i) => {
      if (!spots[i]) return;
      const go = () => {
        if (!this.idle(p)) return;
        const [x, y] = own(team, ...spots[i]);
        p.body.crouchGoal = 1; p.body.guardGoal = 0;
        p.body.move(x, y, { t: hit.t - 0.12, face: Math.atan2(ay - y, ax - x) });
      };
      if (p.free <= this.t) go(); else this.later(p.free + 0.01, go, 'ball');
    });
    this.later(Math.max(this.t, hit.t - 0.46), () => { for (const p of rest) if (this.idle(p) && Math.hypot(p.body.vx, p.body.vy) < 1.2) p.body.hop(hit.t); }, 'ball');
  }

  // -------------------------------------------------------------- points
  landed([x, y]) {
    if (this.phase !== 'rally') return;
    const s = this.shot, good = inside(x, y);
    this.emit('floor', { at: [x, y, 0], inside: good });
    this.point(good ? 1 - sideOf(x) : 1 - s.team, good ? 'in' : 'out', [x, y, 0]);
  }
  point(winner, why, at) {
    if (this.phase !== 'rally') return;
    this.phase = 'dead';
    this.cancel('ball');
    this.cue = null;
    const s = this.shot, p = s.player, kill = s.team === winner;
    let how = why;
    if (kill) {
      if (s.kind === 'serve') { p.stats.aces++; how = 'ace'; }
      else if (s.kind === 'block') { p.stats.blocks++; how = 'block'; }
      else { p.stats.kills++; how = s.style === 'tip' ? 'tip' : s.kind === 'spike' ? 'kill' : 'point'; }
    } else if (s.kind === 'body' && s.from.team === winner) { // off somebody's body: the point belongs to whoever hit it there
      const [stat, name] = { serve: ['aces', 'ace'], block: ['blocks', 'block'], spike: ['kills', 'kill'] }[s.from.kind] ?? ['kills', 'point'];
      s.from.player.stats[stat]++;
      how = name;
    } else if (s.kind === 'block' && s.style === 'tool') {
      how = 'tool';
      const h = this.done?.task.player;
      if (h) h.stats.kills++;
    } else { p.stats.errors++; how = why === 'antenna' ? 'antenna' : why === 'out' ? 'out' : 'error'; }
    this.score[winner]++;
    this.best = Math.max(this.best, this.rally);
    const [a, b] = this.score, over = Math.max(a, b) >= this.target && Math.abs(a - b) >= 2, side = winner !== this.server;
    const hero = kill ? p : s.kind === 'body' && s.from.team === winner ? s.from.player : s.style === 'tool' ? this.done?.task.player : null;
    this.history.push({ winner, how, rally: this.rally, hero: hero?.id ?? null });
    this.emit('point', { winner, how, at, player: hero ?? p, hero, rally: this.rally, score: [...this.score], over, sideOut: side });
    this.later(this.t + 0.35, () => this.feel(winner, over));
    if (side) { this.server = winner; const o = this.order[winner]; this.order[winner] = [o[1], o[2], o[3], o[0]]; }
    if (over) { this.phase = 'over'; this.winner = winner; this.ended = this.t; this.emit('over', { winner }); }
    else this.later(this.t + 1.7, () => { this.emit('next'); if (!this.wait) this.arrange(); });
  }
  /** Joy and frustration. */
  feel(winner, over) {
    const { rng } = this;
    for (const p of this.players) {
      const b = p.body;
      if (b.jump || b.act?.name === 'dive' || (b.act && this.t < b.act.t + 0.3)) { if (p.free > this.t) continue; }
      p.task = null;
      b.crouchGoal = 0; b.guardGoal = 0;
      if (p.team === winner) {
        const [x, y] = own(p.team, 1.7 + rng() * 1.1, rng.range(-0.8, 0.8));
        b.mood(over ? 'cheer' : rng.pick(['cheer', 'fist', 'fist', 'clap']), rng.range(0, 0.25));
        if (!over) b.move(x, y, { speed: 1.6, face: Math.atan2(-b.y, (p.team ? 1.9 : -1.9) - b.x) });
      } else b.mood(rng.pick(over ? ['down', 'hips'] : ['down', 'hips', 'clap']), rng.range(0, 0.4));
    }
    if (over) this.later(this.t + 1.7, () => this.party(winner));
  }
  /** After the last point: the winners get together and jump for as long as anybody looks, the others line up at the net and bow. */
  party(winner) {
    const { rng } = this, line = (team, key) => this.team(team).map((p) => p.body).sort((a, b) => a[key] - b[key]);
    const crew = line(winner, 'x'), rest = line(1 - winner, 'y'), [cx] = own(winner, 2.3, 0), [nx] = own(1 - winner, 0.8, 0);
    crew.forEach((b, i) => { const u = i - 1.5; b.move(cx + u * 0.62, -0.2 - Math.abs(u) * 0.24, { speed: 1.5, face: -Math.PI / 2 - u * 0.22 }); });
    rest.forEach((b, i) => b.move(nx, i - 1.5, { speed: 1.3, face: FACE[1 - winner] }));
    this.later(this.t + 3.4, () => { for (const b of rest) b.mood('bow'); });
    this.later(this.t + 6.4, () => { for (const b of rest) b.mood('clap', rng.range(0, 0.3)); });
    const wave = (k) => {
      const from = rng() < 0.5 ? 0 : 3, name = k % 4 === 3 ? 'clap' : k % 4 === 1 ? 'fist' : 'cheer';
      crew.forEach((b, i) => b.mood(name, Math.abs(i - from) * 0.11));
      if (k < 4) this.emit('cheer', { team: winner, name });
      this.later(this.t + rng.range(2.4, 3.4) + (k > 5 ? 2.5 : 0), () => wave(k + 1));
    };
    this.later(this.t + 2.0, () => wave(0));
  }
}

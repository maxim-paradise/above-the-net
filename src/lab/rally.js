// A rally: six robots, two teams, one ball, and nothing but networks. Serve, receive, set, spike, and over again.
// Every robot has a simulator of its own, so the ball changes hands: what leaves one robot is what the next one gets,
// with its real speed and spin. The coach only says who plays and where to. It plans the next touch from the planned
// one, and once more when the ball is really on its way.
import { Flight, shoot } from '../match/ball.js';
import { inside, NET, R, random, sideOf, WIDE } from '../match/court.js';
import { order, over, KIND, RATE, SPOT } from './coach.js';

const LEAD = 4, SOON = LEAD / RATE; // pictures between a ball that leaves and the coach's second plan
const HIGH = { pass: 0.68, set: 1.36, spike: 1.65 }, NEXT = { serve: 'pass', pass: 'set', set: 'spike', spike: 'pass' }; // the steps of a rally
// What can be done at each step, and by whom: a ball too low for the hands is played with the arms, a bad set goes over the net somehow.
const WAYS = { pass: [['pass', [0, 2, 1]]], set: [['set', [1]], ['pass', [1, 2, 0]]], spike: [['spike', [2]], ['pass', [2, 0, 1]]] };
// Where the three stand, seen from their own side: x to the net, y to the left.
export const HOME = [{ x: -2.65, y: 0.1, yaw: 0 }, { x: -0.95, y: 1.25, yaw: -1.35 }, { x: -2.35, y: -1.1, yaw: 0 }];
const HIT = [-0.78, -1.0]; // where the attack meets the ball
// How the ball really leaves, compared with what was asked for (ahead, left, up in m/s). The coach goes on learning it during play.
const HABIT = { serve: [0, 0, 0], pass: [0, 0, 0], set: [0, 0, 0], spike: [0, 0, 0] };
/** v plus b, given along the way v goes. */
const lean = (v, b, k = 1) => { const l = Math.hypot(v[0], v[1]) || 1, c = v[0] / l, s = v[1] / l; return [v[0] + k * (c * b[0] - s * b[1]), v[1] + k * (s * b[0] + c * b[1]), v[2] + k * b[2]]; };
const NONE = [0, 0, 0], wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a)), clip = (v, m) => Math.min(m, Math.max(-m, v));

export class Rally {
  /** `net`: how much practice they have. `number`: the first serve, the same number gives the same rallies. */
  constructor(hall, net, number = 0) {
    Object.assign(this, { hall, net, number, now: 0, serving: 0, run: 0, best: 0, rallies: 0, touches: 0, wait: 0.8, state: 'pause', tell: () => {} });
    this.vary = null; // for training: a source of chance, then every rally is a little different
    this.habit = structuredClone(HABIT); this.deep = 0.85; this.score = [0, 0];
    this.seat();
    hall.keep = (p) => this.state === 'play' && this.next?.side === (p.i < 3 ? 0 : 1); // only they may have to think again
  }
  /** Six robots; robot 0 to 2 play on the left. */
  seat() {
    this.hall.seat([0, 1].flatMap((side) => HOME.map((h, role) => ({ ...this.place(side, role === 0 && side === this.serving ? { ...h, x: SPOT.serve } : h), net: this.net }))));
  }
  place(side, { x, y, yaw }) { return side ? { x: -x, y: -y, yaw: wrap(yaw + Math.PI) } : { x, y, yaw }; }
  spot(side, role) { const { x, y, yaw } = HOME[role], o = this.off?.[side * 3 + role] ?? NONE; return this.place(side, { x: x + o[0], y: y + o[1], yaw: yaw + o[2] }); }
  shake() { const { vary: r } = this; if (r) this.off = Array.from({ length: 6 }, () => [r.range(-0.3, 0.3), r.range(-0.35, 0.35), r.range(-0.2, 0.2)]); }
  /** Who plays the next ball, when, where, and how should it leave? The best answer first, then what a player would do in need. */
  plan(step, side, flight, from) {
    for (const [kind, roles] of WAYS[step]) for (const role of roles) { const o = this.touch(step, kind, side, role, flight, from); if (o) return o; }
    return null;
  }
  touch(step, kind, side, role, flight, from) {
    const p = this.hall.pupils[side * 3 + role], t = flight.falls(HIGH[kind], from), m = side ? -1 : 1, front = side ? Math.PI : 0;
    if (t === null || p.mode !== 'live' || p === this.by?.p) return null;
    const at = flight.at(t), c = p.coach, left = t - this.now - SOON, there = this.told?.p === p && this.told.kind === kind; // it may be on its way already
    const [x, y] = kind === 'spike' ? HIT.map((v) => v * m) : there ? this.told.at : [c.x + 0.3 * Math.cos(c.yaw), c.y + 0.3 * Math.sin(c.yaw)], off = Math.hypot(at[0] - x, at[1] - y);
    if (off > (kind === 'spike' ? 1.1 : Math.min(2.4, (kind === 'set' ? 0.3 : 0.55) + 1.5 * left)) || left < (kind === 'spike' ? 0.55 : 0.12) || at[0] * m > (kind === 'spike' ? -0.3 : -0.13) || Math.abs(at[1]) > WIDE + 1) return null;
    const foe = this.spot(1 - side, 0);
    if (kind === 'spike') {
      const net = Math.abs(at[0]), aim = front + clip(wrap(Math.atan2(foe.y - at[1], foe.x - at[0]) - front), 0.4), far = Math.min(net + 3.9, Math.hypot(foe.x - at[0], foe.y - at[1]) + 0.45);
      const shot = over(at, front, aim, net, far, 0.4);
      return { step, kind, side, p, t, at, flight, to: shot.to, wish: shot.out, out: lean(shot.out, this.habit.spike, -1), face: front, net };
    }
    const to = step === 'pass' ? [...this.xy(side, 1), HIGH.set] : step === 'set' ? [HIT[0] * m, HIT[1] * m, HIGH.spike] : [foe.x - 0.5 * m, foe.y, 0.9], d = Math.hypot(to[0] - at[0], to[1] - at[1]);
    const v = flight.velocity(t), way = Math.atan2(to[1] - at[1], to[0] - at[0]), base = kind === 'pass' ? Math.atan2(-v[1], -v[0]) : role === 1 ? this.spot(side, 1).yaw : c.yaw;
    const wish = shoot(0, at, to, step === 'set' ? 1.2 : Math.max(1.12, d * 0.3)).v0;
    return { step, kind, side, p, t, at, flight, wish, out: lean(wish, this.habit[kind], -1), to, face: base + wrap(way - base) * (kind === 'pass' ? 0.35 : 0.6), net: 0 };
  }
  xy(side, role) { const { x, y } = this.spot(side, role); return [x, y]; }
  /** Tell a robot's coach. `now` is this rally's clock, the coach has one of its own. */
  order(o, now, again) {
    const { p } = o;
    if (again) this.hall.rewind(p, LEAD, () => this.instruct(o, now)); else this.instruct(o, now);
    return p.age / RATE - now;
  }
  instruct(o, now) {
    const { p } = o, shift = p.age / RATE - now, { t0, p0, v0, w } = o.flight, flight = new Flight(t0 + shift, p0, v0, w);
    order(p.coach, o.kind, { t: o.t + shift, at: o.at, flight, out: o.out, face: o.face });
    p.busy = o.t + (o.kind === 'spike' ? 0.62 : 0.42);
    const back = this.spot(o.side, p.i % 3), id = (p.job = (p.job ?? 0) + 1);
    p.coach.at(p.busy + shift, () => { if (p.job !== id) return; p.coach.move(back.x, back.y, { speed: 1.6, face: back.yaw }); p.coach.crouchGoal = 1; });
  }
  /** The next touch as it should come, so that its robot can start to move. */
  expect(o) {
    const step = NEXT[o.step], side = o.step === 'serve' || o.step === 'spike' ? 1 - o.side : o.side;
    this.next = { step, side }; this.told = null;
    const next = this.plan(step, side, new Flight(o.t, o.at, o.wish));
    if (next) { this.order(next, this.now); this.told = next; }
  }
  /** Not your ball after all. */
  drop({ p }) {
    const c = p.coach, back = this.spot(p.i < 3 ? 0 : 1, p.i % 3);
    if (p.mode !== 'live' || (c.jump && c.now > c.jump.off - 0.35)) return;
    c.rebase(0.3); c.act = c.jump = null; c.steps = []; p.job++; p.busy = 0;
    c.move(back.x, back.y, { speed: 1.6, face: back.yaw }); c.crouchGoal = 1;
  }
  serve() {
    this.shake();
    for (const q of this.hall.pupils) q.spot = this.spot(q.i < 3 ? 0 : 1, q.i % 3); // where they get up again after a fall
    const { hall } = this, side = this.serving, p = hall.pupils[side * 3], shift = p.age / RATE - this.now;
    p.coach.spot = this.spot(side, 0); // after the serve it takes its place in the field
    this.next = this.told = this.by = this.last = null; this.run = 0; this.state = 'serve'; this.rallies++;
    const to = this.spot(1 - side, 0), m = side ? -1 : 1;
    this.server = p.coach;
    p.coach.strict = true; p.coach.mark = [to.x + this.deep * m, to.y]; // a ball that comes down behind the receiver
    p.coach.drill('serve', hall.ahead(p), random(++this.number * 7919 + 5), (b) => {
      hall.send(p, b);
      this.by = { step: 'serve', kind: 'serve', side, p, t: b.hit - shift, at: b.at, out: b.out, wish: lean(b.out, this.habit.serve) };
      this.expect(this.by); this.state = 'play';
    });
  }
  /** The ball has left somebody's hands: from now on it is the next one's. */
  pass() {
    const { p } = this.by, s = p.now, { step, side } = this.next, ball = [0, 1, 2].map((i) => s[36 + i]), v = [0, 1, 2].map((i) => s[39 + i]), w = [0, 1, 2].map((i) => s[42 + i]);
    // What was asked for, what came out.
    const { out, kind } = this.by, h = this.habit[kind], l = Math.hypot(out[0], out[1]) || 1, asked = new Flight(this.by.t, this.by.at, out).velocity(this.now), d = v.map((k, i) => k - asked[i]), miss = [(d[0] * out[0] + d[1] * out[1]) / l, (d[1] * out[0] - d[0] * out[1]) / l, d[2]];
    if (Math.hypot(...miss) < 3) for (let i = 0; i < 3; i++) h[i] = clip(h[i] + 0.1 * (miss[i] - h[i]), 0.6);
    this.run++; this.touches++; this.best = Math.max(this.best, this.run); this.tell('touch', this.by);
    const way = new Flight(this.now, ball, v, w), c = way.crosses(0, this.now), q = c && way.at(c), fair = !q || (q[2] > NET + R * 0.6 && Math.abs(q[1]) < 3.05); // over the net, not under it or past it
    const o = side !== this.by.side && !fair ? null : this.plan(step, side, way, this.now + 0.2) ?? (fair ? this.plan('pass', 1 - this.by.side, way, this.now + 0.2) : null); // a ball that went over by mistake is the others' ball
    if (this.told && this.told.p !== o?.p) this.drop(this.told);
    if (!o) { // nobody can get it: in or out?
      const t = way.falls(R), [x, y] = t ? way.at(t) : [0, 9];
      return this.over(fair && inside(x, y) && sideOf(x) !== this.by.side ? this.by.side : 1 - this.by.side);
    }
    if (this.by.step === 'serve') this.deep = Math.min(1.1, Math.max(0.4, this.deep + 0.2 * (Math.abs(this.spot(side, 0).x) - 0.4 - Math.abs(o.at[0]))));
    const shift = this.order(o, this.now, true);
    this.hall.send(o.p, { kind: KIND[o.kind], start: this.now + shift, hit: o.t + shift, p0: ball, v0: v, w, at: o.at, out: o.out, to: o.to, face: o.face, net: o.net });
    this.last = p; o.from = this.by.side; this.by = o; this.expect(o);
  }
  /** The point goes to the side that did not lose the ball, and with it the serve. */
  over(won = 1 - this.by.side) { this.state = 'pause'; this.wait = 2.2; this.score[won]++; this.won = won; this.tell('over', this.run); }
  /** Fifty times a second, after the simulator. */
  tick() {
    const { hall, by } = this;
    this.now += 1 / RATE;
    if (this.state === 'play') {
      const s = by.p.now, gone = this.now - by.t;
      if (this.last?.balls[0].off) { this.last = null; return this.over(1 - by.from); } // into the net before the next simulator had the ball
      if (this.last && by.p.now[77] < 0.5) { this.last.balls[0].live = false; this.last = null; } // one ball, not two
      const flies = s[77] < 0.5; // or else its simulator still has an earlier ball
      if (flies && by.p.balls[0].off) this.over(1 - (s[78] ? by.side : by.from ?? by.side)); // into the net: the mistake of whoever played it last
      else if (flies && by.p.balls[0].down) this.over(!s[78] && by.from === 1 - by.side && !inside(...by.p.balls[0].down) ? by.side : 1 - by.side); // on the floor: only a ball that others sent out is good for them
      else if (by.p.mode !== 'live') this.over();
      else if (s[78] && s[76] === 0 && gone > -0.1) this.pass();
      else if (gone > 0.25) this.over();
    } else if (this.state === 'serve') { // a server who had to start anew has forgotten the order
      if (hall.pupils[this.serving * 3].coach !== this.server) { this.state = 'pause'; this.wait = 0.8; }
    } else if (this.state === 'pause' && (this.wait -= 1 / RATE) <= 0) {
      if (hall.pupils.some((p) => p.mode !== 'live' || p.age < 40 || this.now < (p.busy ?? 0))) return;
      this.serving = this.won ?? this.serving;
      const p = hall.pupils[this.serving * 3], home = this.place(this.serving, { ...HOME[0], x: SPOT.serve }), far = Math.hypot(p.coach.x - home.x, p.coach.y - home.y);
      if (far > 0.15 || Math.abs(wrap(p.coach.yaw - home.yaw)) > 0.15) { p.coach.move(home.x, home.y, { speed: 1.6, face: home.yaw }); this.wait = 0.3; return; } // back to the line
      this.serve();
    }
  }
}

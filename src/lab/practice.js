// Robots at practice: up to eight of them, each moved by a network, in a simulator that runs in the page. The coach
// walks a third of a second ahead, the network sees what it does and where the ball is, and tells the motors what to do.
import { Pose } from '../rig.js';
import { Flight } from '../match/ball.js';
import { NET, NET_DEEP, R, random } from '../match/court.js';
import { Coach, GRAIN, RATE, slip, twin } from './coach.js';
import { apply, trained } from './knobs.js';

const RING = 64, BALLS = 8, EVENT = 23, LEAD = 18, STATE = 96, PARTS = 8, STEP = 1 / RATE / PARTS, LIFT = 0.55;
const SIZE = [232, 384, 256, 128, 29], NEURONS = 384 + 256 + 128 + 29;
export const NET_BYTES = SIZE.slice(1).reduce((n, o, i) => n + 8 * o + SIZE[i] * o, 8 * SIZE[0]);

/** Write network n of the file into the simulator, with fewer bits per weight if somebody wants to know what that does. */
export function load(L, nets, n, bits = 8) {
  const view = new DataView(nets.buffer, nets.byteOffset, nets.byteLength), all = new Float32Array(L.memory.buffer), eye = L.glasses(n) >> 2, top = 2 ** (bits - 1) - 1;
  const weight = bits < 8 ? (v) => (Math.round((v * top) / 127) * 127) / top : (v) => v;
  let at = n * NET_BYTES, w = L.weights(n) >> 2;
  for (let i = 0; i < SIZE[0] * 2; i++, at += 4) all[eye + i] = view.getFloat32(at, true);
  for (let l = 0; l < 4; l++) {
    const a = SIZE[l], b = SIZE[l + 1], q = at + 8 * b;
    for (let j = 0; j < b; j++) { const s = view.getFloat32(at + 4 * j, true); for (let i = 0; i < a; i++) all[w + i * b + j] = weight(view.getInt8(q + i * b + j)) * s; }
    w += a * b;
    for (let j = 0; j < b; j++) all[w++] = view.getFloat32(at + 4 * (b + j), true);
    at = q + a * b;
  }
}
/** Start the simulator: with SIMD where the browser has it. `nets`: networks as lab/pack.py writes them. */
export async function engine(fast, plain, nets, bits) {
  const make = (code) => WebAssembly.instantiate(code, {}).then((m) => m.instance.exports);
  const L = await make(fast).catch(() => make(plain));
  for (let n = 0; n * NET_BYTES < nets.byteLength; n++) load(L, nets, n, bits);
  return L;
}

/** A ball that nobody plays any more: it flies, bounces and rolls out. */
class Loose {
  constructor() { this.p = [0, 0, -1]; this.v = [0, 0, 0]; this.w = [0, 0, 0]; this.q = [0, 0, 0, 1]; this.flat = [0, 0, 1, 0]; this.age = 99; this.live = false; }
  turn(dt) {
    const [x, y, z, w] = this.q, [a, b, c] = this.w.map((k) => k * dt * 0.5), q = [x + a * w + b * z - c * y, y + b * w + c * x - a * z, z + c * w + a * y - b * x, w - a * x - b * y - c * z], l = Math.hypot(...q);
    this.q = q.map((k) => k / l);
  }
  fall(dt, gravity = 9.81, air = 1) {
    const { p, v, w } = this, s = Math.hypot(...v);
    for (let i = 0; i < 3; i++) v[i] -= (0.032 * air * s * v[i] + (i === 2 ? gravity : 0)) * dt;
    const was = [...p];
    for (let i = 0; i < 3; i++) p[i] += v[i] * dt;
    if (caught(was, p)) { p[0] = Math.sign(was[0]) * R; v[0] *= -0.1; v[1] *= 0.4; v[2] *= 0.5; }
    if (p[2] < R && v[2] < 0) {
      p[2] = R;
      const hard = -v[2], grip = Math.min(1, 0.35 + hard * 0.1);
      v[2] = hard > 0.35 ? hard * 0.74 : 0;
      // The floor drags the skin along until the ball rolls.
      const gx = v[0] - w[1] * R, gy = v[1] + w[0] * R;
      v[0] -= gx * 0.4 * grip; v[1] -= gy * 0.4 * grip; w[1] += (gx * 0.6 * grip) / R; w[0] -= (gy * 0.6 * grip) / R;
      if (hard > 0.8) this.bounced = hard;
    }
    if (p[2] <= R + 1e-3 && !v[2]) for (let i = 0; i < 2; i++) v[i] *= 1 - dt * 0.5;
    this.turn(dt);
  }
}

/** Is there a net between two places of a ball? */
const caught = (a, b) => a[0] * b[0] < 0 && Math.abs(b[1]) < 3.05 && b[2] < NET + R * 0.6 && b[2] > NET - NET_DEEP - R;
const mix = (a, b, u) => a + (b - a) * u;
export class Pupil {
  constructor(rig, i) {
    Object.assign(this, { i, rig, pose: new Pose(rig), last: new Float32Array(STATE), now: new Float32Array(STATE), mode: 'live', wait: 0, net: 0, thrown: 0, shown: null });
    this.balls = [new Loose(), new Loose()]; // the one in play and the one before
    this.score = { balls: 0, on: 0, streak: 0 };
  }
}

export class Practice {
  constructor(rig, L) {
    Object.assign(this, { rig, L, pupils: [], tick: 0, part: 0, left: 0, time: 0, hear: () => {}, world: trained(), cost: { think: 0, move: 0, ticks: 0 } });
    const b = L.memory.buffer;
    this.pages = new Int16Array(b, L.page_ring(), 8 * RING * 36); this.slips = new Float32Array(b, L.ball_ring(), 8 * BALLS * EVENT);
    this.state = Array.from({ length: 8 }, (_, i) => new Float32Array(b, L.robot(i), STATE));
    this.mind = Array.from({ length: 8 }, (_, i) => new Float32Array(b, L.mind(i), NEURONS));
    this.frame = new Float64Array(36);
  }
  /** Another world, another robot: see knobs.js. */
  change(set) { this.world = set; apply(this.L, set); }
  /** Everybody to their places: [{ x, y, yaw, net }]. */
  seat(places) {
    this.part = this.left = 0; // from the beginning of a tick, whatever was going on before
    this.pupils = places.map((s, i) => { const p = new Pupil(this.rig, i); p.spot = s; p.net = s.net ?? 0; this.enrol(p); return p; });
    this.count = places.length;
  }
  /** Put a robot on its feet at its place, with a coach who has just begun. */
  enrol(p) {
    const { L } = this, c = (p.coach = new Coach(this.rig, p.i * 3 + 1));
    c.strict = true; c.spot = p.spot; c.place(p.spot.x, p.spot.y, p.spot.yaw); c.crouch = c.crouchGoal = 1;
    this.slips.fill(-1, p.i * BALLS * EVENT, (p.i + 1) * BALLS * EVENT);
    p.past = null; p.n = 0; p.age = 0; p.free = 0; p.events = [];
    for (let k = -20; k <= LEAD; k++) this.write(p, k);
    L.use(p.i, p.net); L.enrol(p.i, 0); L.tell(p.i);
    p.now.set(this.state[p.i]); p.last.set(p.now); p.mode = 'live';
  }
  write(p, k) {
    for (let h = 0; h < 2; h++) p.coach.advance((k - 0.5 + h * 0.5) / RATE, 0.5 / RATE);
    if (k < 0) return;
    if (this.keep?.(p)) { p.past ??= Array(RING); p.past[k % RING] = { k, coach: twin(p.coach) }; }
    p.coach.frame(this.frame, 0);
    for (let j = 0; j < 36; j++) this.pages[(p.i * RING + (k % RING)) * 36 + j] = Math.round(this.frame[j] * GRAIN[j]);
  }
  /** The coach's clock of a robot: that is when the next order can be given. */
  ahead(p) { return (p.age + LEAD) / RATE; }
  /** The coach changes its mind: back to `lead` pictures ahead of the robot, `go` with a new order, and on from there. */
  rewind(p, lead, go) {
    const k = p.age + lead, old = p.past?.[k % RING];
    if (old?.k !== k) return go(p.coach); // nothing to go back to: from the end, then
    p.coach = old.coach;
    go(p.coach);
    for (let n = k + 1; n <= p.age + LEAD; n++) this.write(p, n);
  }
  /** Throw a ball at a robot. The same number gives the same ball. */
  throw(p, kind, number) {
    if (p.mode !== 'live') return false;
    const t = this.ahead(p);
    if (t < p.free) return false;
    p.free = p.coach.drill(kind, t, random(number * 7919 + 13), (b) => this.send(p, b));
    return true;
  }
  send(p, b) {
    const at = (p.i * BALLS + (p.n % BALLS)) * EVENT;
    this.slips.set(slip(b), at);
    this.slips.fill(-1, (p.i * BALLS + ((p.n + 1) % BALLS)) * EVENT, (p.i * BALLS + ((p.n + 1) % BALLS)) * EVENT + 1);
    this.L.thrown(p.i, p.n);
    p.events[p.n % BALLS] = b; p.n++;
  }
  push(p, x, y, z, seconds) { this.L.push(p.i, x, y, z); p.shove = Math.round(seconds * RATE); }
  /** Let time pass. */
  advance(dt) {
    this.time += dt;
    for (this.left += dt; this.left >= STEP; this.left -= STEP) this.step();
    const u = this.left / STEP;
    for (const p of this.pupils) this.show(p, u, dt);
  }
  step() {
    const { L, count: n, cost } = this, a = performance.now();
    if (this.part === 0) L.decide(n);
    const b = performance.now();
    L.move(n);
    cost.think += b - a; cost.move += performance.now() - b;
    for (const p of this.pupils) { L.tell(p.i); if (p.mode === 'live' || p.mode === 'down') { const t = p.last; p.last = p.now; p.now = t; t.set(this.state[p.i]); this.touch(p); this.mesh(p); } }
    if (++this.part < PARTS) return;
    this.part = 0; this.tick++; cost.ticks++;
    L.grade(n);
    for (const p of this.pupils) this.after(p);
    this.beat?.();
  }
  touch(p) {
    const force = p.now[76];
    if (force > 20 && !(p.last[76] > 20)) this.hear('touch', p, force);
    p.peak = force > 0 ? Math.max(p.peak ?? 0, force) : 0;
  }
  /** Has the ball met the floor, or flown into the net? Asked at every step of the simulator, so that it does not depend on the pictures. */
  mesh(p) {
    const { last: a, now: b } = p, ball = p.balls[0];
    if (!ball.live || ball.off || a[77] > 0.5 || b[77] > 0.5 || a[83] !== b[83] || b[83] !== p.seen) return;
    if (b[38] <= R + 0.01) ball.down ||= [b[36], b[37]]; // where it came down first
    if (!caught(a.subarray(36, 39), b.subarray(36, 39))) return;
    for (let i = 0; i < 3; i++) { ball.p[i] = b[36 + i]; ball.v[i] = b[39 + i] * [-0.1, 0.4, 0.5][i]; ball.w[i] = b[42 + i]; }
    ball.p[0] = Math.sign(a[36]) * R; ball.off = true;
  }
  after(p) {
    L: {
      this.L.tell(p.i);
      const s = this.state[p.i], up = 1 - 2 * (s[4] * s[4] + s[5] * s[5]);
      if (!Number.isFinite(s[2] + s[36] + s[7])) { this.hear('fall', p); p.seen = 0; this.enrol(p); break L; } // a world so strange that the numbers gave up
      p.age++;
      if (p.shove && --p.shove === 0) this.L.push(p.i, 0, 0, 0);
      if (p.mode === 'lift') { if ((p.wait += 1 / RATE / LIFT) >= 1) { p.seen = 0; this.enrol(p); } break L; }
      this.write(p, p.age + LEAD);
      // The ball: which one is in play, and what became of it.
      const n = s[83];
      if (n > p.age * 0 && n !== p.seen) { p.seen = n; p.verdict = null; if (n) { p.balls.reverse(); Object.assign(p.balls[0], { live: true, off: false, down: null, age: 0, q: [0, 0, 0, 1] }); this.hear('throw', p, p.events[(n - 1) % BALLS]); } }
      if (n && s[80] && p.verdict === null && p.events[(n - 1) % BALLS]) {
        const good = !!s[88];
        p.verdict = { good, touched: !!s[78], fault: !!s[79], miss: s[89], at: [s[90], s[91]], net: s[92] };
        p.score.balls++; p.score.on += good ? 1 : 0; p.score.streak = good ? p.score.streak + 1 : 0;
        this.hear('verdict', p, p.verdict);
      }
      // Fallen: on its side, or far below the coach. A deep crouch for a low ball is neither.
      if (p.mode === 'live' && (up < 0.35 || s[2] < this.pages[(p.i * RING + (p.age % RING)) * 36 + 2] / GRAIN[2] - 0.25)) { p.mode = 'down'; p.wait = 1.3; if (n && p.verdict === null) { p.verdict = { good: false, touched: !!s[78], miss: -1 }; p.score.balls++; p.score.streak = 0; this.hear('verdict', p, p.verdict); } this.hear('fall', p); }
      if (p.mode === 'down' && (p.wait -= 1 / RATE) <= 0) { p.mode = 'lift'; p.wait = 0; p.from = Float32Array.from(p.now); }
    }
  }
  /** Where everything is at this moment, between two steps. */
  show(p, u, dt) {
    let a = p.last, b = p.now;
    if (p.mode === 'lift') { // somebody puts it back on its feet
      const w = Math.min(1, p.wait + (this.part * STEP + this.left) / LIFT);
      p.goal ??= this.rest(p); a = p.from; b = p.goal; u = w * w * (3 - 2 * w);
    }
    if (p.mode !== 'lift') p.goal = null;
    const o = p.pose, q = [0, 1, 2, 3].map((i) => a[3 + i]), dot = q[0] * b[3] + q[1] * b[4] + q[2] * b[5] + q[3] * b[6], g = dot < 0 ? -1 : 1;
    for (let i = 0; i < 4; i++) q[i] = mix(q[i], g * b[3 + i], u);
    const l = 1 / Math.hypot(...q);
    o.turn(mix(a[0], b[0], u), mix(a[1], b[1], u), mix(a[2], b[2], u) + (p.mode === 'lift' ? 0.12 * Math.sin(Math.PI * u) : 0), q[1] * l, q[2] * l, q[3] * l, q[0] * l);
    for (let j = 0; j < 29; j++) o.q[j] = mix(a[7 + j], b[7 + j], u);
    o.forward();
    // The ball in play belongs to the simulator, the others are on their own.
    const ball = p.balls[0], held = p.now[77] > 0.5 || p.mode === 'lift' || ball.off;
    for (const k of p.balls) { if (!k.live) continue; k.age += dt; if (k === ball && !held) continue; for (let t = dt; t > 0; t -= 0.004) k.fall(Math.min(t, 0.004), this.world.gravity, this.world.air); if (k.bounced) { this.hear('bounce', p, k.bounced, k.p); k.bounced = 0; } if (k.age > 5 && k !== ball || k.age > 7) { k.live = false; k.p = [0, 0, -1]; } }
    if (ball.live && !held) for (let i = 0; i < 3; i++) { ball.p[i] = p.last[77] > 0.5 ? p.now[36 + i] : mix(p.last[36 + i], p.now[36 + i], u); ball.v[i] = p.now[39 + i]; ball.w[i] = p.now[42 + i]; if (i === 2) ball.turn(dt); }
  }
  rest(p) { const c = new Coach(this.rig, 1), f = new Float64Array(36); c.place(p.spot.x, p.spot.y, p.spot.yaw); c.crouch = c.crouchGoal = 1; for (let i = 0; i < 40; i++) c.advance(i / 100, 1 / 100); c.frame(f, 0); return f; }
}
export { Flight };

// The coach shows a robot what to do. It throws balls, plans how each of them should be played, and moves the way the
// players of the match do. Training (lab/coach.mjs) and the lab on the page use the same coach.
import { Player } from '../motion/skills.js';
import { clamp, G, lerp, smooth } from '../motion/body.js';
import { curve, READY, Track, upper } from '../motion/poses.js';
import { L_HAND, Pose, R_HAND, reach, Rig } from '../rig.js';
import { Flight, shoot } from '../match/ball.js';
import { NET, R } from '../match/court.js';

export const RATE = 50; // pictures of the coach per second; the network decides as often
export const AHEAD = 0.36; // seconds between the coach and the robot in the lab
export const KIND = { pass: 0, set: 1, spike: 2, serve: 3 };
export const SPOT = { pass: -3.1, set: -2.4, spike: -1.77, serve: -4.95 }; // where on the court each skill is practised, metres from the net
// A bounce changes the speed of a ball by FIRM times the speed at which it meets the arms, which are light and give way,
// and not quite in the direction they face: SLANT is what to add to it (ahead, left, up). Both measured in the simulator.
export const FIRM = { pass: 1.464, set: 1.476, spike: 1.256, serve: 1.14 };
const SLANT = { pass: [0.2, -0.16, -0.067], set: [0.157, -0.072, 0.165], spike: [0.095, -0.071, -0.167], serve: [0.121, -0.091, -0.171] };
const TOSS = 1.05; // a lower toss than in the match: the ball comes down slower
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a)), polar = (a, r) => [Math.cos(a) * r, Math.sin(a) * r];

/** Which way the striking surface has to face, and how fast it has to come, to turn the ball from v into out. */
export function strike(v, out, kind) {
  const d = out.map((k, i) => k - v[i]), l = Math.hypot(...d), h = Math.hypot(out[0], out[1]) + 1e-9, c = out[0] / h, s = out[1] / h, [f, q, u] = SLANT[kind];
  const n = [d[0] / l + c * f - s * q, d[1] / l + s * f + c * q, d[2] / l + u], k = 1 / Math.hypot(...n);
  return { n: n.map((x) => x * k), speed: (v[0] * d[0] + v[1] * d[1] + v[2] * d[2]) / l + l / FIRM[kind] };
}
/** Give the coach the order for one ball. `flight` brings it to `at` at time t, `out` is how it should leave. */
export function order(body, kind, { t, at, flight, out, face, start }) {
  const v = flight.velocity(t), { n, speed } = strike(v, out, kind), ball = () => at;
  if (kind === 'pass') return body.pass({ t, at, n, face, ball, v, speed });
  if (kind === 'set') { const l = Math.hypot(...out); return body.set({ t, at, to: out.map((k) => k / l), face, ball, n, speed }); }
  return kind === 'serve' ? body.serve({ t, at, face, n, speed, start, toss: TOSS, glide: 0.9 }) : body.spike({ t, at, face, n, speed, glide: 0.8 });
}
/** The fastest shot from p that clears a net `net` metres ahead and comes down `far` metres away. `ease`: seconds more than that. */
export function over(p, face, aim, net, far, ease = 0) {
  const c = Math.cos(face), s = Math.sin(face), to = [p[0] + Math.cos(aim) * far, p[1] + Math.sin(aim) * far, R];
  for (let fly = 0.4; ; fly += 0.01) {
    const g = shoot(0, p, to, fly), k = g.find((r) => (r[0] - p[0]) * c + (r[1] - p[1]) * s - net);
    if ((k !== null && g.at(k)[2] > NET + R + 0.06) || fly > 2) return { out: shoot(0, p, to, fly + ease).v0, to };
  }
}

// The players of the match whip their trunks around like people do. A real waist is five times too weak for that, so the
// coach keeps the trunk quiet and gives legs and arms time: every one of these poses can be reached with the real motors.
const cocked = [-150, 42, 8, 2, 66, 0, 12];
const SWING = new Track([
  [-1.35, upper([0, 0, 5], [-8, 10, 0, 55, 0, 0, 0])],
  [-0.9, upper([0, 0, 6], [4, 12, 0, 60, 0, 0, 0], [2, 14, 0, 58, 0, 0, 0])],
  [-0.42, upper([-7, 0, 1], [-96, 16, 0, 52, 0, 0, 0], [-104, 34, 6, 18, 44, 0, 8])],
  [-0.14, upper([-9, 0, -1], [-108, 18, 0, 50, 0, 0, 0], cocked)],
  [0.14, upper([-3, 0, 0], [-84, 20, 0, 46, 0, 0, 0], [-128, 20, 0, 62, 70, 0, 0])],
  [0.6, upper([0, 0, 6], [-44, 18, 4, 44, 14, 0, 0], [-60, 18, 4, 52, 40, 0, 0])],
  [1.1, READY],
]);
const YAW = curve([-1, 0], [-0.4, -0.16], [-0.12, -0.17], [0.2, -0.04], [0.6, 0]), PITCH = curve([-1.35, 0.1], [-0.7, 0.13], [-0.22, 0.03], [0.1, 0.03], [0.5, 0.09], [1.1, 0.1]), FLAT = () => 0;
const TOSSED = new Track([
  [-2.4, upper([0, 0, 6], [-34, 4, -14, 34, -10, 0, 4])],
  [-TOSS - 0.36, upper([0, 0, 10], [-26, 4, -12, 48, -10, 0, 4])],
  [-TOSS, upper([0, 0, 0], [-104, 8, -10, 70, -8, 0, 8])],
  [-TOSS + 0.2, upper([0, 0, 0], [-104, 14, 0, 58, 0, 0, 0], [-98, 20, 0, 46, 10, 0, 4])],
  ...SWING.t.map((t, i) => [t, SWING.v[i]]).filter(([t]) => t > -0.6),
]);
const LIFT = new Track([
  [-0.62, READY],
  [-0.3, upper([0, 0, -3], [-92, 14, 24, 8, 30, -10, 34])],
  [-0.05, upper([0, 0, -4], [-103, 12, 24, 14, 30, -6, 36])],
  [0.2, upper([0, 0, -4], [-122, 18, 14, 42, 38, -2, 26])],
  [0.55, upper([0, 0, 0], [-108, 20, 8, 44, 38, 0, 10])],
  [1.1, READY],
]);

// A blow as motors can do it. In the match a hand is wherever the ball needs it. Here every joint of the arm has to get
// up to speed: evenly, from rest, for `T` seconds, and stop again in `S` seconds. HEEL: where a hand is hardest, between palm and wrist.
const ARM = [15, 22], HAND = [L_HAND, R_HAND], ELBOW = [19, 26], HEEL = [0.042, -0.032, 0], CUP = [0.02, -0.032, 0];
const LOAD = [0.0072, 0.0072, 0.0014, 0.0022, 0.0002, 0.002, 0.0014]; // inertia over torque of the seven motors of an arm
const EFFORT = [0.06, 0.06, 0.05, 0.05, 0.1, 0.12, 0.12]; // how little each of them likes to move: the wrists have to be firm
const EVEN = 0.02; // seconds before and after the hit in which the hand keeps its speed: nobody meets a ball to the millisecond
const way = (u, T, S) => (u < -EVEN ? -EVEN + (u < -EVEN - T ? -T / 2 : u + EVEN + (u + EVEN) ** 2 / (2 * T)) : u <= EVEN ? u : EVEN + (u < EVEN + S ? u - EVEN - (u - EVEN) ** 2 / (2 * S) : S / 2));

/** A copy of a coach as it is now. What never changes (the robot's model, tracks, functions) is shared. */
export function twin(o, seen = new Map()) {
  if (o === null || typeof o !== 'object' || o instanceof Rig || o instanceof Track) return o;
  if (seen.has(o)) return seen.get(o);
  if (o instanceof ArrayBuffer) { const b = o.slice(0); seen.set(o, b); return b; }
  if (ArrayBuffer.isView(o)) { const v = new o.constructor(twin(o.buffer, seen), o.byteOffset, o.length); seen.set(o, v); return v; }
  const c = Array.isArray(o) ? [] : Object.create(Object.getPrototypeOf(o));
  seen.set(o, c);
  for (const k of Object.keys(o)) c[k] = twin(o[k], seen);
  return c;
}
/** A player as calm as a real machine: no sprints, no sudden stops. */
export class Coach extends Player {
  constructor(rig, seed = 1) {
    super(rig, { seed });
    this.maxAccel = 5; this.maxSpeed = 1.9;
    this.jobs = [];
    this.spot = { x: 0, y: 0, yaw: 0 }; // where it goes back to
  }
  /**
   * Plan one arm's way through a ball. `body(e)` puts a pose where the body is e seconds after the hit, without this arm.
   * `point` of `link` then has to move with the speed v. Without `goal` the arm hits from where the pose has it.
   */
  stroke(side, body, { link, point, v, goal, joints = 7, least = 0.1 }) {
    const p = (this.sketch ??= new Pose(this.rig)), first = ARM[side], q = new Float64Array(7), J = [], e = 0.004, tip = () => p.point(link, ...point);
    const put = (at) => { body(p, at); for (let i = 0; i < 7; i++) p.q[first + i] = q[i]; p.forward(); };
    body(p, 0); p.forward();
    if (goal) reach(p, first, 7, { link, point, at: goal.at, axisA: [0, side ? 1 : -1, 0], dirA: goal.n, wA: 0.5, axisB: [1, 0, 0], dirB: goal.f, wB: goal.f ? 0.15 : 0 }, Float64Array.from(p.q), 0.004, 40);
    for (let i = 0; i < 7; i++) q[i] = p.q[first + i];
    // How the body carries the hand along, and what each joint adds.
    put(-e); const a = tip(); put(e); const b = tip(), need = v.map((k, i) => k - (b[i] - a[i]) / (2 * e));
    for (let j = 0; j < joints; j++) { q[j] += e; put(0); const c = tip(); q[j] -= 2 * e; put(0); const d = tip(); q[j] += e; J.push(c.map((k, i) => (k - d[i]) / (2 * e))); }
    // The least effort that gives this speed, exactly along v and roughly across it: dq = W J' (J W J' + L)^-1 v.
    const len = Math.hypot(...v), d = v.map((k) => k / len);
    const A = [0, 1, 2].map((r) => [0, 1, 2].map((c) => J.reduce((s, o, j) => s + (o[r] * o[c]) / EFFORT[j] ** 2, 0) + (r === c ? 5 : 0) - 4.9 * d[r] * d[c]));
    const x3 = (m, n) => [m[1] * n[2] - m[2] * n[1], m[2] * n[0] - m[0] * n[2], m[0] * n[1] - m[1] * n[0]], k0 = x3(A[1], A[2]), k1 = x3(A[2], A[0]), k2 = x3(A[0], A[1]), det = A[0][0] * k0[0] + A[0][1] * k0[1] + A[0][2] * k0[2];
    const y = [0, 1, 2].map((i) => (k0[i] * need[0] + k1[i] * need[1] + k2[i] * need[2]) / det), dq = new Float64Array(7);
    let T = least;
    J.forEach((o, j) => { dq[j] = clamp((o[0] * y[0] + o[1] * y[1] + o[2] * y[2]) / EFFORT[j] ** 2, -25, 25); T = Math.max(T, (LOAD[j] * Math.abs(dq[j])) / 0.55); });
    T = Math.min(T, 0.24);
    return { side, q, dq, T, S: T * 1.15 };
  }
  /** Where the body will be around the hit of the current act: standing at (x, y). */
  stand(x, y, face) {
    const a = this.act, u = new Float64Array(17);
    return (p, e) => { a.track.at(e, u); p.root(x, y, a.level(e), face, a.pitch(e), a.roll?.(e) ?? 0); for (let i = 0; i < 17; i++) p.q[12 + i] = u[i]; };
  }
  brace(p, n, face, o) { return super.brace(p, n, face, { waist: 0.2, ...o }); }
  pass(o) {
    const at = super.pass(o), body = this.stand(at.x, at.y, o.face), v = o.n.map((k) => k * o.speed);
    this.act.hands = null;
    this.act.strokes = [0, 1].map((side) => this.stroke(side, body, { link: ELBOW[side], point: [0.125, 0, 0], v, joints: 4, least: 0.17 }));
    return at;
  }
  set(o) {
    const c = Math.cos(o.face), s = Math.sin(o.face), at = super.set({ ...o, at: [o.at[0] - 0.08 * c, o.at[1] - 0.08 * s, o.at[2] + 0.02] }), z = clamp(o.at[2] - 0.63, 0.5, 0.75), soft = 0.42;
    Object.assign(this.act, { hands: null, track: LIFT, level: curve([-0.62, 0.7], [-0.28, z - 0.1], [0, z], [0.24, Math.min(z + 0.07, 0.765)], [0.75, 0.755]), pitch: curve([-0.62, 0.05], [-0.1, 0], [0.4, 0], [0.9, 0.05]) });
    const body = this.stand(at.x, at.y, o.face), v = o.n.map((k) => k * o.speed);
    this.act.strokes = [0, 1].map((side) => { // a hand on either side below the ball
      const m = side ? -1 : 1, d = [-s * soft * m - o.n[0] * 0.91, c * soft * m - o.n[1] * 0.91, -o.n[2] * 0.91], l = Math.hypot(...d), n = d.map((k) => -k / l);
      return this.stroke(side, body, { link: HAND[side], point: [CUP[0], CUP[1] * m, 0], v, goal: { at: o.at.map((k, i) => k - n[i] * R), n, f: [-c * 0.2, -s * 0.2, 0.98] } });
    });
    return at;
  }
  /** The way to the net and off the floor: longer steps in time, a longer push, legs that just hang. */
  plant(off, face, m, L, R) {
    const c = Math.cos(face), s = Math.sin(face), { x: tx, y: ty } = this.goal;
    const plan = [[R, 1.42, 1.14, 0.95, 0.06], [L, 1.1, 0.8, 0.62, 0.07], [R, 0.74, 0.46, 0, 0.07], [L, 0.52, 0.27, 0, 0.06]];
    const times = [off - 0.95, off - 0.62].filter((t) => t > this.now), path = this.forecast(times);
    if (times.length === 1) path.unshift(null);
    this.steps = [];
    plan.forEach(([foot, lift, land, , h], i) => {
      const t0 = Math.max(off - lift, this.now), t1 = off - land, side = foot === 0 ? 1 : -1, p = path[i];
      if (t1 < this.now + 0.14 || (i < 2 && !p)) return;
      const ahead = i === 2 ? -0.03 : 0.05, x = i < 2 ? p.x : tx + c * ahead, y = i < 2 ? p.y : ty + s * ahead, wide = i < 2 ? 0.1 : 0.14;
      this.steps.push({ foot, t0, t1, x: x - s * wide * side, y: y + c * wide * side, yaw: face + 0.06 * side, h, kick: 0.2 });
    });
  }
  anchor() { // where the palm is at the hit, seen from the pelvis
    if (this.rig.calm) return this.rig.calm;
    const p = new Pose(this.rig), u = SWING.at(0);
    p.root(0, 0, 0, YAW(0), PITCH(0), 0);
    for (let i = 0; i < 17; i++) p.q[12 + i] = u[i];
    p.q.set([-153, -27, 0, 78, -84, 0, -2].map((k) => (k * Math.PI) / 180), 22);
    p.forward();
    return (this.rig.calm = p.point(R_HAND, HEEL[0], -HEEL[1], 0));
  }
  serve(o) {
    const out = super.serve(o), low = -TOSS - 0.3;
    const level = curve([-2.4, 0.755], [low, 0.68], [-TOSS, 0.755], [-0.7, 0.7]);
    this.act.level = (k) => (k < -0.72 ? level(k) : null);
    return out;
  }
  spike(o) {
    const { t, at, face, n, speed, glide } = o, c = Math.cos(face), s = Math.sin(face), out = super.spike({ ...o, track: o.name === 'serve' ? TOSSED : SWING, at: at.map((k, i) => k + n[i] * 0.05) }); // a bent arm can still push
    const a = this.act, j = this.jump, u = new Float64Array(17), up = t - j.off;
    Object.assign(a, { hands: [], yaw: YAW, pitch: PITCH, roll: FLAT });
    Object.assign(j, { push: 0.3, load: 0.58, dip: j.zOff - 0.15 * j.vz - 0.01 });
    j.legs = [1, -1].map((q) => [{ t: t + 0.04, v: [-0.03, 0.125 * q, -0.735, 0.4] }, { t: j.land, v: [0.03, 0.13 * q, -0.755, 0.15] }]);
    a.strokes = [this.stroke(1, (p, e) => {
      a.track.at(e, u); p.root(out.x + glide * c * e, out.y + glide * s * e, j.zOff + j.vz * (up + e) - 0.5 * G * (up + e) ** 2, face + YAW(e), PITCH(e), 0);
      for (let i = 0; i < 17; i++) p.q[12 + i] = u[i];
    }, { link: R_HAND, point: [HEEL[0], -HEEL[1], 0], v: n.map((k) => k * speed), goal: { at: at.map((k, i) => k - n[i] * R), n } })];
    return out;
  }
  touch(dt) {
    super.touch(dt); // hands that hold a ball
    const a = this.act, { pose, rig } = this;
    if (!a?.strokes) return;
    const u = this.now - a.t;
    for (const { side, q, dq, T, S } of a.strokes) {
      const w = u < -T - EVEN ? smooth(1 + (u + T + EVEN) / 0.34) : u > S + EVEN ? smooth(1 - (u - S - EVEN) / 0.5) : 1, first = ARM[side];
      if (w <= 0) continue;
      for (let i = 0; i < 7; i++) { const j = first + i; pose.q[j] = lerp(pose.q[j], clamp(q[i] + dq[i] * way(u, T, S), rig.lo[j] + 0.03, rig.hi[j] - 0.03), w); }
      pose.forward(first + 1, first + 7);
    }
  }
  /** Do something at time t. */
  at(t, go) { this.jobs.push({ t, go }); this.jobs.sort((a, b) => a.t - b.t); }
  advance(t, dt) {
    while (this.jobs.length && this.jobs[0].t <= t) this.jobs.shift().go(t);
    this.update(t, dt);
  }
  /**
   * Make up one ball at time t and play it. `made` gets the ball: when it starts, when it is hit, where, and how it
   * should leave. Returns when the coach is free again.
   */
  drill(kind, t, rng, made) {
    const f = this.facing, c = Math.cos(f), s = Math.sin(f), here = (x, y) => [this.goal.x + c * x - s * y, this.goal.y + s * x + c * y];
    const u = [rng.range(-0.5, 0.3), rng.range(-0.6, 0.6), rng.range(-0.35, 0.35)], back = rng.range(1, 1.7), pace = rng.range(1.1, 1.7);
    const after = (when) => this.at(when, () => {
      const { x, y, yaw } = this.spot, C = Math.cos(yaw), S = Math.sin(yaw);
      if (this.strict) this.move(x, y, { speed: 1.6, face: yaw }); // on the page everybody has a place
      else if (kind === 'spike' || kind === 'serve') this.move(this.x - c * back, this.y * 0.6 - s * back * 0.4, { speed: pace, face: yaw + u[2] });
      else this.move(x + C * u[0] - S * u[1], y + S * u[0] + C * u[1], { speed: pace, face: yaw + u[2] });
      this.crouchGoal = 1;
    });
    // A ball from a team mate: the coach gets ready for the one that was planned. When the real one is on its way, it
    // plans again from a moment later on, and what it had in mind before was wrong.
    const relay = this.relay && kind !== 'serve', call = t, long = (a, b, c, d) => (relay ? rng.range(c, d) : rng.range(a, b));
    if (relay) t += rng.range(0.25, 0.9);
    if (kind === 'serve') {
      this.move(this.x + this.vx * 0.1, this.y + this.vy * 0.1, { speed: 1.5, face: f });
      this.hold(f); this.crouchGoal = 0;
      this.at(t + 0.6, (now) => {
        const { x, y } = this, release = now + 0.57, hit = release + TOSS, side = rng.range(-0.12, 0.12), run = rng.range(0.75, 1);
        const p = [x + c * run - s * side, y + s * run + c * side, rng.range(1.6, 1.7)], top = [x + c * 0.33, y + s * 0.33, 1.36], flight = shoot(release, top, p, TOSS);
        const net = this.strict ? -p[0] / c : rng.range(3.4, 4.2), { mark } = this, aim = mark ? f + clamp(wrap(Math.atan2(mark[1] - p[1], mark[0] - p[0]) - f), -0.25, 0.25) : f + rng.range(-0.2, 0.2);
        const { out, to } = over(p, f, aim, net, mark ? Math.hypot(mark[0] - p[0], mark[1] - p[1]) : net + rng.range(1.2, 3.8), mark ? 0.42 : rng.range(0.05, 0.5)), start = release + 0.04; // by then it is out of the hands
        made({ kind: KIND.serve, start, hit, p0: flight.at(start), v0: flight.velocity(start), w: [0, 0, 0], at: p, out, to, face: f, net });
        order(this, kind, { t: hit, at: p, flight, out, face: f, start: { x, y } });
        after(hit + 0.62);
      });
      return t + 0.6 + 0.57 + TOSS + 0.62 + 1.35;
    }
    let T, p, q, from, out, flight, face = f, net = 0, w = [0, 0, 0];
    const turn = this.strict ? [f, f] : [f * 0.4, f * 0.3];
    for (let n = 0; ; n++) {
      if (kind === 'pass') {
        T = long(0.8, 1.35, 0.85, 1.5);
        const reach = Math.max(0, T - 0.42) * 1.25, a = rng.range(0, 2 * Math.PI), r = reach * Math.sqrt(rng());
        p = [...here(0.42 + 0.8 * Math.cos(a) * r, Math.sin(a) * r), rng.range(0.58, 0.78)];
        const far = rng.range(3.5, 8), side = turn[0] + rng.range(-0.45, 0.45), to = polar(turn[1] + rng.range(-0.75, 0.75), rng.range(1.4, 3.6));
        from = [p[0] + Math.cos(side) * far, p[1] + Math.sin(side) * far, rng.range(0.95, 2.4)];
        w = [rng.range(-6, 6), rng.range(-25, 8), rng.range(-8, 8)];
        q = [p[0] + to[0], p[1] + to[1], 1.38];
        out = shoot(0, p, q, long(0.86, 1.08, 0.95, 1.25)).v0;
        const incoming = Math.atan2(from[1] - p[1], from[0] - p[0]);
        face = incoming + wrap(Math.atan2(to[1], to[0]) - incoming) * 0.35;
      } else if (kind === 'set') {
        T = long(0.78, 1.06, 0.95, 1.25);
        const reach = Math.max(0, T - 0.38) * 1.1, a = rng.range(0, 2 * Math.PI), r = reach * Math.sqrt(rng());
        p = [...here(0.16 + Math.cos(a) * r, Math.sin(a) * r), rng.range(1.3, 1.42)];
        const o = polar(f + rng.range(-1.9, 1.9), rng.range(1.4, 3.6)), to = polar(f + rng.range(-0.9, 0.9), rng.range(0.9, 2.8));
        from = [p[0] + o[0], p[1] + o[1], rng.range(0.68, 1.4)];
        q = [p[0] + to[0], p[1] + to[1], 1.7];
        out = shoot(0, p, q, long(0.74, 1.0, 0.95, 1.3)).v0;
        face = f + wrap(Math.atan2(to[1], to[0]) - f) * 0.6;
      } else {
        T = long(1.0, 1.24, 1.05, 1.35);
        net = rng.range(0.45, 0.8);
        p = [...here(this.strict ? -this.goal.x / c - net : rng.range(0.85, 1.45), rng.range(-0.3, 0.3)), rng.range(1.6, 1.7)];
        const o = polar(f + (rng() < 0.5 ? 1 : -1) * rng.range(0.9, 1.9), rng.range(1, 2.8));
        from = [p[0] + o[0], p[1] + o[1], rng.range(1.0, 1.5)];
        ({ out, to: q } = over(p, f, f + rng.range(-0.4, 0.4), net, net + rng.range(2.2, 4), relay ? rng.range(0, 0.35) : 0.04));
      }
      flight = shoot(t, from, p, T, w);
      if (!this.strict || n > 30) break;
      // Neither the ball that comes nor the one that goes may end in the net.
      const k = from[0] > 0 ? flight.find((r) => -r[0]) : null, home = kind === 'spike' ? Math.abs(q[1]) < 2.4 : q[0] < -0.35;
      if (home && (k === null || flight.at(k)[2] > NET + 0.2)) break;
    }
    const hit = t + T, wait = kind === 'spike' ? 0.62 : 0.42;
    made({ kind: KIND[kind], start: t, hit, p0: flight.p0, v0: flight.v0, w, at: p, out, to: q, face: f, net });
    if (relay) {
      const off = rng.range(0, kind === 'spike' ? 0.4 : 0.2 + 0.7 * (T - 0.3)), plan = new Flight(t, from, flight.v0.map((v) => v + rng.range(-off, off)), w), guess = plan.falls(p[2], t + 0.5);
      if (guess !== null) this.at(call, () => order(this, kind, { t: guess, at: plan.at(guess), flight: plan, out, face }));
    }
    const seen = Math.ceil(t * RATE - 1e-6), lead = 3 + Math.floor(rng() * 6);
    if (relay) this.at((seen + lead) / RATE + 0.004, (now) => { if (this.wrong) this.doubt(now, seen, lead); order(this, kind, { t: hit, at: p, flight, out, face }); });
    else this.at(t + ( kind === 'spike' ? 0 : rng.range(0.04, 0.12)), () => order(this, kind, { t: hit, at: p, flight, out, face }));
    after(hit + wait);
    return hit + wait + (kind === 'spike' ? 1.35 : 0.85);
  }
  /** Write down what the coach would have done from here on without the news. */
  doubt(now, seen, lead) {
    const old = twin(this), rows = new Float64Array(16 * 36);
    old.jobs = [];
    for (let k = 0; k < 16; k++) { for (let h = 0; h < 2; h++) old.advance(now + (k + h * 0.5) / RATE, 0.5 / RATE); old.frame(rows, k * 36); }
    this.wrong.push({ seen, lead, rows });
  }
  /** Walk somewhere else. */
  stroll(t, rng) {
    const x = rng.range(-1.3, 1.3), y = rng.range(-1.6, 1.6);
    this.move(x, y, { speed: rng.range(1, 1.8), face: rng.range(-0.9, 0.9) });
    this.crouchGoal = rng() < 0.6 ? 1 : 0;
    return t + 0.9 + Math.hypot(x - this.x, y - this.y) * 0.7;
  }
  /** Pelvis (place, then turn as w x y z) and 29 joints, as the simulator wants them. */
  frame(o, i) {
    const { T, R: M, q } = this.pose, tr = M[0] + M[4] + M[8];
    let w, x, y, z;
    if (tr > 0) { const k = 2 * Math.sqrt(tr + 1); w = k / 4; x = (M[7] - M[5]) / k; y = (M[2] - M[6]) / k; z = (M[3] - M[1]) / k; }
    else if (M[0] > M[4] && M[0] > M[8]) { const k = 2 * Math.sqrt(1 + M[0] - M[4] - M[8]); w = (M[7] - M[5]) / k; x = k / 4; y = (M[1] + M[3]) / k; z = (M[2] + M[6]) / k; }
    else if (M[4] > M[8]) { const k = 2 * Math.sqrt(1 + M[4] - M[0] - M[8]); w = (M[2] - M[6]) / k; x = (M[1] + M[3]) / k; y = k / 4; z = (M[5] + M[7]) / k; }
    else { const k = 2 * Math.sqrt(1 + M[8] - M[0] - M[4]); w = (M[3] - M[1]) / k; x = (M[2] + M[6]) / k; y = (M[5] + M[7]) / k; z = k / 4; }
    o[i] = T[0]; o[i + 1] = T[1]; o[i + 2] = T[2]; o[i + 3] = w; o[i + 4] = x; o[i + 5] = y; o[i + 6] = z;
    for (let j = 0; j < 29; j++) o[i + 7 + j] = q[j];
  }
}
// A frame as 36 whole numbers: places in 1/4000 m, the turn in 1/32767, joints in 1/8000 rad.
export const GRAIN = Float64Array.from({ length: 36 }, (_, i) => (i < 3 ? 4000 : i < 7 ? 32767 : 8000));
/** A ball as the simulator reads it. */
export const slip = (b) => [b.kind, b.start, b.hit, ...b.p0, ...b.v0, ...b.w, ...b.at, ...b.out, b.to[0], b.to[1], Math.cos(b.face), Math.sin(b.face), b.net];

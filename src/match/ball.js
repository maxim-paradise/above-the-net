// The ball: gravity, air drag and spin. Every flight between two touches is integrated ahead of time,
// so the match knows where and when it can be played, and a shooting solver aims a touch so that the
// ball reaches a given point at a given moment.
import { NET, NET_DEEP, R, WIDE } from './court.js';

export const G = 9.81;
const DRAG = 0.032; // 0.5 rho Cd A / m for a 0.26 kg volleyball
const LIFT = 0.004; // Magnus acceleration per (spin x speed)
const H = 1 / 240;

const accel = (v, w, out) => {
  const k = -DRAG * Math.hypot(v[0], v[1], v[2]);
  out[0] = k * v[0] + LIFT * (w[1] * v[2] - w[2] * v[1]);
  out[1] = k * v[1] + LIFT * (w[2] * v[0] - w[0] * v[2]);
  out[2] = k * v[2] + LIFT * (w[0] * v[1] - w[1] * v[0]) - G;
};
const a1 = [0, 0, 0], a2 = [0, 0, 0], vm = [0, 0, 0];
const advance = (p, v, w, h) => { // midpoint rule
  accel(v, w, a1);
  for (let i = 0; i < 3; i++) vm[i] = v[i] + a1[i] * h * 0.5;
  accel(vm, w, a2);
  for (let i = 0; i < 3; i++) { p[i] += vm[i] * h; v[i] += a2[i] * h; }
};

export class Flight {
  /** Starts at time t0 from p with velocity v and spin w (rad/s, world axes). */
  constructor(t0, p, v, w = [0, 0, 0]) {
    Object.assign(this, { t0, p0: [...p], v0: [...v], w: [...w] });
    this.track = [[...p, ...v]];
  }
  row(k) {
    const { track, w } = this;
    while (track.length <= k) {
      const l = track[track.length - 1], p = [l[0], l[1], l[2]], v = [l[3], l[4], l[5]];
      advance(p, v, w, H);
      track.push([...p, ...v]);
    }
    return track[k];
  }
  at(t, out = [0, 0, 0]) {
    const s = Math.max(0, (t - this.t0) / H), k = Math.floor(s), u = s - k, a = this.row(k), b = this.row(k + 1);
    for (let i = 0; i < 3; i++) out[i] = a[i] + (b[i] - a[i]) * u;
    return out;
  }
  velocity(t, out = [0, 0, 0]) {
    const s = Math.max(0, (t - this.t0) / H), k = Math.floor(s), u = s - k, a = this.row(k), b = this.row(k + 1);
    for (let i = 0; i < 3; i++) out[i] = a[i + 3] + (b[i + 3] - a[i + 3]) * u;
    return out;
  }
  /** First time after `from` at which test(row) changes from false to true, refined between samples. */
  find(value, from = this.t0, limit = 4) {
    let k = Math.max(0, Math.ceil((from - this.t0) / H - 1e-9)), last = value(this.row(k));
    for (const end = k + limit / H; k < end; k++) {
      const next = value(this.row(k + 1));
      if (last < 0 && next >= 0) return this.t0 + (k + last / (last - next)) * H;
      last = next;
    }
    return null;
  }
  /** When it passes the plane x = c, in either direction. */
  crosses(c, from) {
    const dir = Math.sign(this.v0[0]) || 1;
    return this.find((r) => (r[0] - c) * dir, from);
  }
  /** When it comes down through height z. */
  falls(z, from) {
    return this.find((r) => (r[5] < 0 ? z - r[2] : -1), from);
  }
}

/** Velocity that takes the ball from p to q in T seconds, spinning at w. */
export function shoot(t0, p, q, T, w = [0, 0, 0]) {
  const v = [0, 1, 2].map((i) => (q[i] - p[i]) / T + (i === 2 ? 0.5 * G * T : 0));
  for (let n = 0; ; n++) {
    const f = new Flight(t0, p, v, w);
    if (n === 6) return f;
    const e = f.at(t0 + T);
    for (let i = 0; i < 3; i++) v[i] += (q[i] - e[i]) / T;
  }
}

/** Height and side offset where a flight passes the net, or null if it never does. */
export function netCrossing(flight) {
  if (flight.p0[0] * flight.v0[0] >= 0) return null;
  const t = flight.crosses(0);
  if (t === null) return null;
  const p = flight.at(t);
  return p[2] < 0 ? null : { t, y: p[1], z: p[2] };
}

const HALL = { x: 11.6, y: 7.1 };
const mix = [0, 0, 0], q0 = [0, 0, 0], q1 = [0, 0, 0], u0 = [0, 0, 0], u1 = [0, 0, 0];

export class Ball {
  constructor() {
    this.p = [0, 0, R];
    this.v = [0, 0, 0];
    this.w = [0, 0, 0];
    this.q = [0, 0, 0, 1]; // orientation, for the seams
    this.mode = 'loose'; // loose | held | flight
    this.flight = null;
    this.last = null; // what the ball was doing before the current flight
    this.dwell = 0;
    this.nudge = null;
    this.bounces = 0;
    this.press = null; // the last time something pushed on it
    this.flat = [0, 0, 1, 0]; // direction of that push, and how deep the skin gives way, in radii
  }
  /** Something pushes the ball along n and changes its speed by dv within +-d seconds. */
  squeeze(t, dv, d) {
    const l = Math.hypot(dv[0], dv[1], dv[2]);
    if (l < 0.5) return;
    this.press = { t, n: dv.map((k) => k / l), d: Math.max(d * 1.3, 0.014), k: Math.min(0.3, 0.0125 * l * Math.min(1, Math.sqrt(0.012 / Math.max(d, 1e-3)))) };
  }
  skin(t) {
    const { press: q, flat } = this, u = q ? Math.abs(t - q.t) / q.d : 1;
    if (u < 1) { const c = Math.cos((u * Math.PI) / 2); flat[0] = q.n[0]; flat[1] = q.n[1]; flat[2] = q.n[2]; flat[3] = q.k * c * c; } else flat[3] = 0;
  }
  hold(path) {
    this.mode = 'held';
    this.path = path;
    this.flight = null;
    this.nudge = null;
  }
  /** Hand over to a new flight. Around its start the ball is in contact for +-dwell seconds. */
  launch(flight, dwell = 0) {
    this.last = this.mode === 'held' ? { at: this.path, velocity: (t) => this.path(t + 5e-4).map((v, i) => (v - this.path(t - 5e-4)[i]) / 1e-3) } : this.flight;
    this.mode = 'flight';
    this.flight = flight;
    this.dwell = this.last ? dwell : 0;
    this.nudge = null;
    if (this.last) { const v = this.last.velocity(flight.t0); this.squeeze(flight.t0, flight.v0.map((k, i) => k - v[i]), dwell); }
  }
  /** Same touch, better decision: change where the ball is going without a visible jump. */
  amend(flight, now) {
    const before = this.at(now);
    this.nudge = null;
    this.flight = flight;
    const after = this.at(now);
    this.nudge = { t: now, d: before.map((v, i) => v - after[i]) };
  }
  at(t, out = [0, 0, 0]) {
    if (this.mode === 'held') return this.path(t);
    if (this.mode === 'loose') { for (let i = 0; i < 3; i++) out[i] = this.p[i]; return out; }
    const f = this.flight, d = this.dwell, k = t - f.t0;
    if (d && k < -d) return this.last.at(t, out);
    if (d && k < d) { // squeezed between hands: a smooth turn from the old path to the new one
      const h = 2 * d, u = (k + d) / h, x = u * u, y = x * u;
      const a = this.last.at(f.t0 - d, q0), b = f.at(f.t0 + d, q1), va = this.last.velocity(f.t0 - d, u0), vb = f.velocity(f.t0 + d, u1);
      for (let i = 0; i < 3; i++) out[i] = (2 * y - 3 * x + 1) * a[i] + (y - 2 * x + u) * h * va[i] + (3 * x - 2 * y) * b[i] + (y - x) * h * vb[i];
    } else f.at(t, out);
    if (this.nudge) {
      const fade = Math.exp(-(t - this.nudge.t) * 26);
      for (let i = 0; i < 3; i++) out[i] += this.nudge.d[i] * fade;
    }
    return out;
  }
  update(t, dt, events) {
    if (this.mode === 'loose') this.roll(dt, events, t);
    else {
      this.at(t, mix);
      for (let i = 0; i < 3; i++) { if (dt > 0) this.v[i] = (mix[i] - this.p[i]) / dt; this.p[i] = mix[i]; }
      if (this.mode === 'held') this.w.fill(0);
      else { const k = 1 - Math.exp(-dt * 60); for (let i = 0; i < 3; i++) this.w[i] += (this.flight.w[i] - this.w[i]) * k; }
    }
    this.spin(dt);
    this.skin(t);
  }
  /** Nobody is playing it: bounce off the floor, the net and the walls, then roll to rest. */
  release(t) {
    if (this.mode === 'flight') { this.flight.velocity(t, this.v); this.w = [...this.flight.w]; this.at(t, this.p); }
    this.mode = 'loose';
    this.bounces = 0;
  }
  roll(dt, events, t = 0) {
    const { p, v, w } = this;
    const before = p[0];
    if (p[2] > R + 1e-4 || v[2] > 0.05) advance(p, v, w, dt);
    else { for (let i = 0; i < 2; i++) { v[i] *= Math.exp(-dt * 0.55); p[i] += v[i] * dt; } p[2] = R; v[2] = 0; }
    if (p[2] < R) {
      const hit = -v[2];
      p[2] = R;
      v[2] = hit > 0.45 ? hit * 0.74 : 0;
      // Friction trades sliding for spin.
      const sx = v[0] - w[1] * R, sy = v[1] + w[0] * R;
      v[0] -= sx * 0.4 * 0.7; v[1] -= sy * 0.4 * 0.7;
      w[1] += (sx * 0.6 * 0.9) / R; w[0] -= (sy * 0.6 * 0.9) / R; w[2] *= 0.7;
      this.bounces++;
      if (hit > 0.6) { this.squeeze(t, [0, 0, hit * 1.74], 0.012); events?.('bounce', { at: [...p], speed: hit }); }
    } else if (p[2] <= R + 1e-4) { w[1] = v[0] / R; w[0] = -v[1] / R; w[2] *= Math.exp(-dt * 2); }
    if (Math.abs(p[1]) < WIDE + 0.3 && p[2] < NET + R && p[2] > NET - NET_DEEP - R && Math.abs(p[0]) < R && before * v[0] < 0) {
      const s = Math.sign(before) || 1;
      if (Math.abs(v[0]) > 0.4) events?.('net', { at: [0, p[1], p[2]], speed: Math.abs(v[0]) });
      p[0] = s * R;
      v[0] = s * Math.abs(v[0]) * 0.12; v[1] *= 0.6; v[2] *= 0.55;
      for (let i = 0; i < 3; i++) w[i] *= 0.4;
    }
    for (const [i, lim] of [[0, HALL.x - R], [1, HALL.y - R]]) if (Math.abs(p[i]) > lim) {
      if (Math.abs(v[i]) > 0.5) events?.('bounce', { at: [...p], speed: Math.abs(v[i]), wall: true });
      p[i] = Math.sign(p[i]) * lim;
      this.squeeze(t, [0, 1, 2].map((k) => (k === i ? -1.6 * v[i] : 0)), 0.012);
      v[i] *= -0.6;
    }
  }
  spin(dt) {
    const { q, w } = this, s = Math.hypot(w[0], w[1], w[2]);
    if (s * dt < 1e-6) return;
    const h = (s * dt) / 2, k = Math.sin(h) / s, c = Math.cos(h), [x, y, z] = [w[0] * k, w[1] * k, w[2] * k];
    const [a, b, d, e] = q;
    q[0] = c * a + x * e + y * d - z * b;
    q[1] = c * b - x * d + y * e + z * a;
    q[2] = c * d + x * b - y * a + z * e;
    q[3] = c * e - x * a - y * b - z * d;
    const l = Math.hypot(...q);
    for (let i = 0; i < 4; i++) q[i] /= l;
  }
}

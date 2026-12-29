// One robot: a planar root that obeys acceleration limits, feet that stay where they are planted, a
// pelvis that flies on a parabola, an upper body on keyframed tracks, and IK that ties hands and feet to
// the world. Everything is a function of match time, so touches land exactly when the plan says.
import { Pose, reach, V, L_FOOT, R_FOOT, TORSO, L_HAND, R_HAND, PELVIS } from '../rig.js';
import { flip, UPPER, STAND, READY, GUARD, RUN } from './poses.js';

export const G = 9.81;
export const SOLE = 0.035; // ankle above the floor
const TOE = 0.1; // ball of the foot in front of the ankle
const LEG = 0.597; // hip-roll axis to ankle with a straight knee
const HIP = [0.0, 0.1165, -0.1335]; // hip-roll axis in the pelvis frame
export const BALL = 0.105;
// Palm centre and the way it faces, in the hand link. Mirrored in y for the right hand.
export const PALM = [0.105, -0.024, 0], FACE = [0, -1, 0];
export const SPOT = 0.125; // from the elbow to where a ball lies on the forearm
const PULL = 1; // while a hand is only on its way, it keeps close to the written pose
export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, u) => a + (b - a) * u;
export const smooth = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
const ease = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * u * (u * (6 * u - 15) + 10));
export const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
/** Cubic Hermite from (a, va) to (b, vb) over h seconds. */
export const herm = (t, h, a, va, b, vb) => {
  const u = clamp(t / h, 0, 1), u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * a + (u3 - 2 * u2 + u) * h * va + (-2 * u3 + 3 * u2) * b + (u3 - u2) * h * vb;
};
const table = (x, ...rows) => {
  if (x <= rows[0][0]) return rows[0][1];
  for (let i = 1; i < rows.length; i++)
    if (x <= rows[i][0])
      return lerp(rows[i - 1][1], rows[i][1], (x - rows[i - 1][0]) / (rows[i][0] - rows[i - 1][0]));
  return rows[rows.length - 1][1];
};

// Hips and knees fall back to this when the foot leaves them a choice.
const NEUTRAL = Float64Array.from([-0.35, 0.03, 0.05, 0.7, -0.35, 0, -0.35, -0.03, -0.05, 0.7, -0.35, 0]);
// Points that touch the floor in a dive: hips, chest, knees, toes, elbows, hands, forehead.
const SKIN = [[PELVIS, 0.07, 0, -0.02], [PELVIS, 0.07, 0.05, -0.12], [PELVIS, 0.07, -0.05, -0.12], [TORSO, 0.12, 0, 0.12], [TORSO, 0.1, 0, 0.26],
  [4, 0.05, 0, 0], [10, 0.05, 0, 0], [L_FOOT, 0.12, 0, -0.035], [R_FOOT, 0.12, 0, -0.035], [L_FOOT, -0.05, 0, -0.035], [R_FOOT, -0.05, 0, -0.035],
  [L_HAND, 0.12, 0, -0.02], [R_HAND, 0.12, 0, -0.02], [L_HAND, 0.12, 0, 0.02], [R_HAND, 0.12, 0, 0.02], [19, 0.02, 0, 0], [26, 0.02, 0, 0], [TORSO, 0.09, 0, 0.45]];

class Foot {
  constructor(side) {
    this.side = side; // +1 left, -1 right
    this.x = this.y = this.yaw = this.pitch = 0;
    this.z = 0;
    this.down = true;
    this.t0 = this.t1 = this.s = this.last = 0;
    this.z0 = this.p0 = 0;
    this.to = { x: 0, y: 0, yaw: 0 };
    this.h = 0.08;
    this.kick = 0;
    this.heel = 0; // how far the heel has come up because the leg ran out of length
    this.lifted = 0;
  }
  lift(now, t1, h, kick = 0) {
    this.down = false;
    this.t0 = this.last = now;
    this.t1 = Math.max(t1, now + 0.06);
    this.s = 0;
    this.h = h;
    this.kick = kick;
    this.z0 = this.z; this.p0 = Math.max(this.pitch, this.heel);
    this.heel = 0;
  }
  /** Close the remaining distance to the target, so the target may still move during the step. */
  swing(now) {
    const u = clamp((now - this.t0) / (this.t1 - this.t0), 0, 1), s = ease(u) * 0.6 + smooth(u) * 0.4;
    const { to } = this, k = s >= 1 ? 1 : clamp((s - this.s) / (1 - this.s), 0, 1), dt = Math.max(now - this.last, 1e-6);
    let dx = (to.x - this.x) * k, dy = (to.y - this.y) * k;
    const d = Math.hypot(dx, dy), far = 9.5 * dt;
    if (d > far) { dx *= far / d; dy *= far / d; }
    this.x += dx; this.y += dy;
    this.yaw += clamp(wrap(to.yaw - this.yaw) * k, -14 * dt, 14 * dt);
    this.s = s; this.last = now;
    this.z = this.z0 * (1 - smooth(u * 1.6)) + this.h * Math.sin(Math.PI * Math.pow(u, 0.86)) ** 1.15;
    // Heel kicks up behind, then the toes come up for a heel strike.
    this.pitch = this.p0 * (1 - smooth(u * 2)) + this.kick * (Math.sin(Math.PI * clamp(u * 1.7, 0, 1)) * 0.9 -
      0.32 * smooth((u - 0.55) / 0.4));
    if (u >= 1) { this.down = true; this.z = 0; }
  }
}

export class Body {
  constructor(rig, { team = 0, number = 1, left = false, seed = 0 } = {}) {
    this.rig = rig;
    this.team = team;
    this.number = number;
    this.left = left; // left-handed
    this.seed = seed;
    this.pose = new Pose(rig);
    this.feet = [new Foot(1), new Foot(-1)];
    this.base = new Float64Array(29); // posture the arm IK leans to
    this.u = new Float64Array(UPPER); // upper body before IK
    this.offset = new Float64Array(UPPER); // inertial blending: difference that fades out
    this.drift = new Float64Array(UPPER);
    this.prev = new Float64Array(UPPER);
    this.rate = new Float64Array(UPPER);
    this.tmp = new Float64Array(UPPER);
    this.push = [0, 0]; // acceleration to step aside for somebody
    this.jolt = { q: new Float64Array(UPPER), v: new Float64Array(UPPER), z: 0, p: 0, r: 0, vz: 0, vp: 0, vr: 0, on: false }; // recoil
    this.now = 0;
    this.place(0, 0, 0);
  }

  // -------------------------------------------------------------- orders from the match
  place(x, y, yaw) {
    Object.assign(this, { x, y, yaw, vx: 0, vy: 0, ax: 0, ay: 0, spin: 0 });
    this.z = this.sz = 0.76; this.vz = 0;
    this.pitch = this.roll = this.vpitch = this.vroll = this.sp = this.sr = 0;
    this.sy = yaw;
    this.phase = 0;
    this.walking = false;
    this.goal = { x, y, vx: 0, vy: 0, t: null, speed: 2.2 };
    this.facing = yaw;
    this.crouch = 0; this.crouchGoal = 0;
    this.guard = 0; this.guardGoal = 0;
    this.act = null;
    this.jump = null;
    this.steps = [];
    this.half = 0.13;
    this.stagger = 0.03 * Math.sin(this.seed * 2.4 + 0.7);
    this.fade = null; this.pending = false; this.skid = null;
    for (const f of this.feet) {
      f.x = x - Math.sin(yaw) * this.half * f.side;
      f.y = y + Math.cos(yaw) * this.half * f.side;
      Object.assign(f, { z: 0, pitch: 0, yaw: yaw + 0.1 * f.side, down: true });
    }
    this.offset.fill(0); this.drift.fill(0); this.rate.fill(0);
    this.u.set(STAND); this.prev.set(STAND);
    return this;
  }
  /** Run to a spot. `t`: be there at that time, moving at (vx, vy). */
  move(x, y, { t = null, vx = 0, vy = 0, speed = 2.2, face = null } = {}) {
    Object.assign(this.goal, { x, y, vx, vy, t, speed });
    if (face !== null) this.facing = face;
  }

  /** Be at a spot at time t: standing if there is time to stop, otherwise running through it as slowly as possible. */
  arrive(x, y, t, face) {
    const dx = x - this.x, dy = y - this.y, d = Math.hypot(dx, dy) || 1;
    let vx = 0, vy = 0;
    for (let v = 0; v <= 2.6; v += 0.65) {
      vx = (dx / d) * v; vy = (dy / d) * v;
      this.move(x, y, { t: v ? t : t - 0.05, vx, vy, face });
      const goal = { ...this.goal }, [p] = this.forecast([t]);
      Object.assign(this.goal, goal);
      if (Math.hypot(p.x - x, p.y - y) < 0.025) break;
    }
    return [vx, vy];
  }

  // -------------------------------------------------------------- root
  drive(dt) {
    const g = this.goal;
    const j = this.jump;
    if (j && this.now > j.off && this.now <= j.land) {
      if (j.meet && !j.aimed) { // nothing pushes in the air: pick the speed that gets there on time
        const left = Math.max(j.meet.t - this.now + dt, 0.05);
        this.vx = (j.meet.x - this.x) / left; this.vy = (j.meet.y - this.y) / left;
        j.aimed = true;
      }
      this.x += this.vx * dt; this.y += this.vy * dt;
      this.ax = this.ay = 0;
      return;
    }
    if (this.skid && this.now > this.skid.from) { // belly on the floor
      if (this.now > this.skid.to) { this.skid = null; Object.assign(g, { x: this.x, y: this.y, t: null, vx: 0, vy: 0 }); }
      else {
        const v = Math.hypot(this.vx, this.vy), cut = Math.max(0, v - this.skid.mu * dt) / Math.max(v, 1e-6);
        this.vx *= cut; this.vy *= cut;
        this.x += this.vx * dt; this.y += this.vy * dt;
        this.ax = this.ay = 0;
        return;
      }
    }
    if (g.t !== null && (g.vx || g.vy) && this.now > g.t + 0.012 && !(j && this.now <= j.off)) { // ran through the spot: come to rest further on, not back there
      const side = Math.sign(this.x) || 1, x = this.x + this.vx * 0.16;
      Object.assign(g, { x: x * side < 0.36 ? 0.36 * side : x, y: this.y + this.vy * 0.16, t: null, vx: 0, vy: 0, speed: 2.4 });
    }
    const dx = g.x - this.x, dy = g.y - this.y, d = Math.hypot(dx, dy);
    let tau, damp = 4;
    if (g.t !== null && g.t - this.now > 0.012) tau = g.t - this.now;
    else { tau = Math.max(0.34, d / (0.6 * g.speed)); damp = 4.9; }
    let ax = (6 * dx) / (tau * tau) - (damp * this.vx + 2 * g.vx) / tau;
    let ay = (6 * dy) / (tau * tau) - (damp * this.vy + 2 * g.vy) / tau;
    ax += this.push[0]; ay += this.push[1];
    const a = Math.hypot(ax, ay), top = this.maxAccel ?? 11;
    if (a > top) { ax *= top / a; ay *= top / a; }
    this.vx += ax * dt; this.vy += ay * dt;
    const v = Math.hypot(this.vx, this.vy), lim = this.maxSpeed ?? 4.2;
    if (v > lim) { this.vx *= lim / v; this.vy *= lim / v; }
    this.x += this.vx * dt; this.y += this.vy * dt;
    const k = 1 - Math.exp(-dt * 22);
    this.ax += (ax - this.ax) * k; this.ay += (ay - this.ay) * k;
  }
  /** Where the root will be at time t if nothing changes (same law as drive). */
  forecast(times) {
    const s = { x: this.x, y: this.y, vx: this.vx, vy: this.vy, ax: this.ax, ay: this.ay, now: this.now, skid: this.skid, push: this.push };
    this.skid = null; this.push = [0, 0];
    const out = [];
    for (const t of times) {
      while (this.now < t - 1e-6) {
        const h = Math.min(1 / 120, t - this.now);
        this.now += h;
        this.drive(h);
      }
      out.push({ x: this.x, y: this.y, vx: this.vx, vy: this.vy });
    }
    Object.assign(this, s);
    return out;
  }

  // -------------------------------------------------------------- feet
  home(f, x, y, yaw, half = this.half) {
    const c = Math.cos(yaw), s = Math.sin(yaw), l = half * f.side, a = this.stagger * f.side;
    return { x: x + c * a - s * l, y: y + s * a + c * l, yaw: yaw + 0.1 * f.side };
  }
  gait(dt) {
    const speed = Math.hypot(this.vx, this.vy), T = table(speed + 0.3 * Math.abs(this.spin), [0.2, 0.62], [1, 0.58], [2, 0.5], [3, 0.46], [4.2, 0.42]);
    const duty = table(speed, [0.2, 0.62], [1.2, 0.56], [2.2, 0.45], [3.6, 0.36]);
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    const ahead = (this.vx * cy + this.vy * sy) / Math.max(speed, 0.3);
    this.half = lerp(this.half, lerp(0.128, 0.19, Math.max(this.crouch, this.guard * 0.6)) * (speed > 1.6 && ahead > 0.6 ? 0.72 : 1), 1 - Math.exp(-dt * 7));
    let off = 0;
    for (const f of this.feet) {
      const h = this.home(f, this.x, this.y, this.yaw);
      if (f.down) off = Math.max(off, Math.hypot(h.x - f.x, h.y - f.y), 0.32 * Math.abs(wrap(h.yaw - f.yaw)));
    }
    const settled = speed < 0.14 && Math.abs(this.spin) < 0.5 && off < (this.walking ? 0.035 : 0.075);
    if (settled && this.feet[0].down && this.feet[1].down) { this.walking = false; return; }
    if (!this.walking) {
      // Lift the foot that is furthest behind the way we are going.
      this.walking = true;
      const lag = this.feet.map((f) => {
        const h = this.home(f, this.x + this.vx * 0.2 + this.ax * 0.03, this.y + this.vy * 0.2 + this.ay * 0.03, this.yaw);
        return Math.hypot(h.x - f.x, h.y - f.y);
      });
      this.phase = lag[0] >= lag[1] ? duty - 1e-4 : duty + 0.5 - 1e-4;
    }
    this.phase = (this.phase + dt / T) % 1;
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i], ph = (this.phase + i * 0.5) % 1;
      if (ph < duty) {
        if (!f.down) { f.t1 = Math.min(f.t1, this.now); f.swing(this.now); }
        continue;
      }
      const rest = (1 - ph) * T;
      if (f.down) {
        if (settled && this.feet[1 - i].down) continue;
        if (ph - duty > 0.3 * (1 - duty)) continue; // too late in the cycle to start a step: wait for the next one
        const room = clamp((this.z - 0.42) / 0.25, 0, 1); // a deep crouch leaves no space for high steps
        f.lift(this.now, this.now + rest, clamp(0.045 + 0.042 * speed * (0.45 + 0.55 * Math.max(0, ahead)) * room, 0.045, 0.19),
          clamp((speed - 0.5) * 0.36, 0, 0.85) * ahead * room);
      }
      f.t1 = this.now + rest;
      if (rest > 0.03) {
        const w = this.yaw + clamp(this.spin * rest, -0.6, 0.6);
        const px = this.x + this.vx * rest + 0.5 * this.ax * rest * rest, py = this.y + this.vy * rest + 0.5 * this.ay * rest * rest;
        const h = this.home(f, px, py, w), lead = duty * T * 0.5;
        const lx = clamp(this.vx * lead, -0.34, 0.34), ly = clamp(this.vy * lead, -0.34, 0.34);
        f.to.x = h.x + lx; f.to.y = h.y + ly; f.to.yaw = h.yaw;
        // Side steps close, they never cross: stay on your own side of the other foot.
        const o = this.feet[1 - i], ox = o.down ? o.x : o.to.x, oy = o.down ? o.y : o.to.y;
        const gap = (-(f.to.x - ox) * sy + (f.to.y - oy) * cy) * f.side, short = 0.15 - gap;
        if (short > 0) { f.to.x -= sy * f.side * short; f.to.y += cy * f.side * short; }
      }
      f.swing(this.now);
    }
  }
  /** Feet that follow a written list of steps (attack run, block, serve). */
  script() {
    for (const f of this.feet) if (!f.down) f.swing(this.now);
    while (this.steps.length && this.steps[0].t0 <= this.now) {
      const s = this.steps.shift(), f = this.feet[s.foot];
      f.to.x = s.x; f.to.y = s.y; f.to.yaw = s.yaw;
      f.lift(Math.max(s.t0, this.now - 0.03), s.t1, s.h, s.kick);
      f.swing(this.now);
    }
  }
  /** Bring both feet under the body in time for a jump off two feet. */
  gather(off) {
    const [{ x, y }] = this.forecast([off]), late = Math.max(this.now + 0.12, off - 0.14);
    const order = this.feet.map((f) => ({ f, h: this.home(f, x, y, this.facing, 0.14) }))
      .map((o) => ({ ...o, d: Math.hypot(o.h.x - o.f.x, o.h.y - o.f.y) })).sort((a, b) => b.d - a.d);
    order.forEach(({ f, h, d }, i) => {
      if (!f.down) { Object.assign(f.to, h); f.t1 = Math.max(f.t1, this.now + Math.min(0.16, d * 0.5)); }
      else if (d > 0.04) this.steps.push({ foot: f.side > 0 ? 0 : 1, t0: this.now + 0.05 * i, t1: late + 0.05 * i, ...h, h: 0.05, kick: 0.2 });
    });
    this.steps.sort((a, b) => a.t0 - b.t0);
  }
  /** Feet in flight: offsets from the pelvis on a small spline, from where they left to where they land. */
  fly() {
    const j = this.jump, { now } = this, cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      if (f.down || !j.from[i]) {
        const dx = f.x - this.x, dy = f.y - this.y;
        j.from[i] = [dx * cy + dy * sy, -dx * sy + dy * cy, f.z + SOLE + f.lifted - this.z, Math.max(f.pitch, f.heel), wrap(f.yaw - this.yaw)];
        f.heel = 0;
        f.down = false;
      }
      const keys = j.legs[i], a = j.from[i];
      let k = 0;
      while (k < keys.length - 1 && now > keys[k].t) k++;
      const p = k ? keys[k - 1].v : a, q = keys[k].v, t0 = k ? keys[k - 1].t : j.off;
      const u = smooth((now - t0) / (keys[k].t - t0)), v = p.map((c, n) => lerp(c, q[n], u));
      f.x = this.x + v[0] * cy - v[1] * sy;
      f.y = this.y + v[0] * sy + v[1] * cy;
      f.z = Math.max(0, this.z + v[2] - SOLE);
      f.pitch = v[3];
      f.yaw = this.yaw + lerp(a[4], 0.06 * f.side, smooth((now - j.off) / 0.14));
    }
  }

  // -------------------------------------------------------------- pelvis
  /** Ballistic jump: squat, push, fly, absorb. `legs`: per foot, [{ t, v: [ahead, left, up, pitch] }] or a function of the landing time. */
  leap({ off, rise, zOff = 0.845, dip = 0.55, push = 0.17, load = 0.36, legs }) {
    // rise: pelvis height gained by the time of contact, measured from take-off.
    const vz = Math.sqrt(2 * G * rise + 0.09), up = (vz - 0.3) / G, zDown = 0.79;
    const land = off + (vz + Math.sqrt(vz * vz + 2 * G * (zOff - zDown))) / G;
    this.jump = { off, vz, zOff, zDown, up, land, dip, push, load, from: [null, null], start: null, legs: typeof legs === 'function' ? legs(land) : legs };
    return this.jump;
  }
  height(dt) {
    const { now } = this;
    if (this.jump?.prone && now > this.jump.land + 0.9) this.jump = null;
    const j = this.jump?.prone ? null : this.jump;
    const speed = Math.hypot(this.vx, this.vy);
    const calm = lerp(lerp(0.762, 0.715, clamp(speed / 2.4, 0, 1)), 0.655, this.crouch) - 0.045 * this.guard * (1 - this.crouch);
    if (j) {
      const { push, load } = j;
      if (now > j.off - load && now <= j.off) {
        if (!j.start) j.start = { t: now - dt, z: this.z, v: this.vz };
        const z0 = this.z, bottom = Math.max(j.off - push, j.start.t + 0.02);
        this.z = this.sz = now < bottom ? herm(now - j.start.t, bottom - j.start.t, j.start.z, j.start.v, j.dip, 0)
          : herm(now - bottom, j.off - bottom, j.dip, 0, j.zOff, j.vz);
        this.vz = (this.z - z0) / dt;
        return;
      }
      if (now > j.off && now <= j.land) {
        const t = now - j.off;
        this.z = this.sz = j.zOff + j.vz * t - 0.5 * G * t * t;
        this.vz = j.vz - G * t;
        return;
      }
      if (now > j.land + 0.45) this.jump = null;
    }
    const soft = j && now > j.land ? 8.2 : 13; // knees give after a landing
    const az = soft * soft * (calm - this.sz) - 1.75 * soft * this.vz;
    this.vz += az * dt;
    this.sz += this.vz * dt;
    const a = this.act, level = a?.level?.(now - a.t) ?? null, was = this.z;
    if (level === null) { this.z = this.sz; return; }
    const w = this.weight(a);
    this.z = lerp(this.sz, level, w);
    if (w === 1) { this.sz = this.z; this.vz = (this.z - was) / dt; } // the spring takes over from here
  }
  lean(dt) {
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw), a = this.act;
    const fwd = this.ax * cy + this.ay * sy, lat = -this.ax * sy + this.ay * cy;
    const vf = this.vx * cy + this.vy * sy;
    const pitch = clamp(fwd * 0.026 + vf * 0.035, -0.22, 0.3) + 0.13 * this.crouch, roll = clamp(-lat * 0.022, -0.2, 0.2);
    const k = 15, w = a ? this.weight(a) : 0, t = a ? this.now - a.t : 0;
    this.vpitch += (k * k * (pitch - this.sp) - 2 * k * this.vpitch) * dt; this.sp += this.vpitch * dt;
    this.vroll += (k * k * (roll - this.sr) - 2 * k * this.vroll) * dt; this.sr += this.vroll * dt;
    // Skills write their own curves: a spring would lag behind the swing and the hand would miss.
    this.pitch = a?.pitch ? lerp(this.sp, a.pitch(t), w) : this.sp;
    this.roll = a?.roll ? lerp(this.sr, a.roll(t) * (a.flip ? -1 : 1), w) : this.sr;
    this.yaw = this.sy + (a?.yaw ? a.yaw(t) * w * (a.flip ? -1 : 1) : 0);
  }
  turn(dt) {
    let want = clamp(wrap(this.facing - this.sy) * 11, -6.5, 6.5);
    // Hips can only turn so far over a planted foot: wait for the next step.
    if (!this.jump || this.now < this.jump.off) for (const f of this.feet) if (f.down) want *= clamp((1.05 - wrap(this.sy - f.yaw) * Math.sign(want)) / 0.4, 0, 1);
    this.spin += clamp(want - this.spin, -60 * dt, 60 * dt);
    this.sy += this.spin * dt;
  }

  // -------------------------------------------------------------- upper body
  weight(a) {
    const t = this.now - a.t;
    return smooth((this.now - Math.max(a.begun, a.t + a.track.start)) / (a.ease ?? 0.12)) * (1 - smooth((t - a.track.end + 0.2) / 0.2));
  }
  /** Start a skill: whatever the body is doing now becomes the state the springs carry on from. */
  begin(act) {
    this.sp = this.pitch; this.sr = this.roll; this.sy = this.yaw; this.sz = this.z;
    this.act = act;
    act.begun = this.now;
    this.rebase(0.22);
    act.wait = this.now < act.t + act.track.start;
    return act;
  }
  /** Start fading from whatever the arms are doing right now. */
  rebase(time = 0.25) {
    this.fade = { t: this.now, w: 5.2 / time };
    this.pending = true;
  }
  arms(dt, look) {
    const u = this.tmp, a = this.act, speed = Math.hypot(this.vx, this.vy);
    const t = a ? this.now - a.t : 0;
    if (a?.wait && t >= a.track.start) { a.wait = false; this.rebase(0.25); }
    if (a && t >= a.track.start && t <= a.track.end) {
      a.track.at(t, u);
      if (a.flip) flip(u, u);
    } else {
      const run = smooth((speed - 1.3) / 1.4), low = Math.max(this.crouch, 0.25 * smooth(speed)), g = this.guard;
      for (let i = 0; i < UPPER; i++) {
        let v = lerp(STAND[i], READY[i], low);
        v = lerp(v, GUARD[i], g * (1 - run));
        u[i] = lerp(v, RUN[i], run);
      }
      // Arms swing against the legs, the torso against the pelvis.
      const s = Math.sin(this.phase * 2 * Math.PI + 0.5) * (this.walking ? 1 : 0);
      const amp = (0.1 + 0.62 * run) * smooth(speed / 0.8) * (1 - 0.8 * g);
      u[3] += s * amp; u[10] -= s * amp;
      u[6] -= Math.max(0, s) * amp * 0.5; u[13] -= Math.max(0, -s) * amp * 0.5;
      u[0] -= s * amp * 0.22;
      const breathe = Math.sin(this.now * 1.9 + this.seed * 2.1);
      u[2] += 0.012 * breathe; u[3] += 0.015 * breathe; u[10] += 0.015 * breathe;
      if (look) {
        const bearing = wrap(Math.atan2(look.y - this.y, look.x - this.x) - this.yaw);
        const d = Math.hypot(look.x - this.x, look.y - this.y), el = Math.atan2(look.z - 1.15, Math.max(d, 0.6));
        this.gazeYaw = lerp(this.gazeYaw ?? 0, clamp(bearing, -0.75, 0.75), 1 - Math.exp(-dt * 7));
        this.gazeUp = lerp(this.gazeUp ?? 0, clamp(el, -0.4, 0.95), 1 - Math.exp(-dt * 6));
        u[0] += this.gazeYaw * 0.85;
        u[2] += -0.34 * this.gazeUp;
      }
    }
    if (this.pending) {
      for (let i = 0; i < UPPER; i++) { this.offset[i] = this.prev[i] - u[i]; this.drift[i] = this.rate[i]; }
      this.pending = false;
    }
    if (this.fade) {
      const s = this.now - this.fade.t, w = this.fade.w, e = Math.exp(-w * s);
      if (e < 0.003) this.fade = null;
      else for (let i = 0; i < UPPER; i++) u[i] += (this.offset[i] + (this.drift[i] * 0.6 + w * this.offset[i]) * s) * e;
    }
    for (let i = 0; i < UPPER; i++) {
      this.rate[i] = dt > 0 ? clamp((u[i] - this.prev[i]) / dt, -25, 25) : 0;
      this.prev[i] = this.u[i] = u[i];
    }
    this.recoil(dt);
  }

  // -------------------------------------------------------------- impacts
  /**
   * A ball strikes a link: the momentum J (N s, world axes) goes in at the point p and runs down the chain.
   * Every joint gets the angular momentum about its own axis, shared out over the inertia it carries.
   */
  knock(link, p, J) {
    const { pose: { R, T }, rig, jolt } = this;
    for (let b = link; b > PELVIS; b = rig.parent[b]) {
      if (b <= R_FOOT) break; // legs stand on the floor
      const a = rig.axis[b], o = b * 9, k = b * 3, x = R[o + a], y = R[o + 3 + a], z = R[o + 6 + a];
      const dx = p[0] - T[k], dy = p[1] - T[k + 1], dz = p[2] - T[k + 2];
      const twist = (y * dz - z * dy) * J[0] + (z * dx - x * dz) * J[1] + (x * dy - y * dx) * J[2];
      let inertia = 0.02; // the rotor of the motor, seen through its gearbox
      for (let c = b; c < rig.mass.length; c++) {
        let q = c;
        while (q > b) q = rig.parent[q];
        if (q !== b) continue;
        const ex = T[c * 3] - T[k], ey = T[c * 3 + 1] - T[k + 1], ez = T[c * 3 + 2] - T[k + 2], along = ex * x + ey * y + ez * z;
        inertia += rig.mass[c] * (ex * ex + ey * ey + ez * ez - along * along + 0.0025);
      }
      jolt.v[b - 13] = clamp(jolt.v[b - 13] + twist / inertia, -9, 9);
    }
    const M = rig.totalMass, cy = Math.cos(this.yaw), sy = Math.sin(this.yaw), ahead = J[0] * cy + J[1] * sy, left = -J[0] * sy + J[1] * cy, arm = p[2] - this.z;
    this.vx += J[0] / M; this.vy += J[1] / M;
    jolt.vz += (J[2] / M) * 1.5;
    jolt.vp += (ahead * arm - J[2] * ((p[0] - this.x) * cy + (p[1] - this.y) * sy)) / 3.2; // 35 kg on a 0.3 m radius of gyration
    jolt.vr -= (left * arm) / 3.2;
  }
  /** Motors pull every joint back like a damped spring. */
  recoil(dt) {
    const { jolt, u } = this, { q, v } = jolt, k = 17, c = 2 * 0.62 * k;
    if (!jolt.on && !v.some((x) => x !== 0) && !jolt.vz && !jolt.vp) return;
    let most = 0;
    for (let i = 0; i < UPPER; i++) {
      v[i] += (-k * k * q[i] - c * v[i]) * dt; q[i] += v[i] * dt;
      u[i] += q[i];
      most = Math.max(most, Math.abs(q[i]), Math.abs(v[i]) / k);
    }
    for (const [x, w] of [['z', 13], ['p', 11], ['r', 11]]) {
      jolt['v' + x] += (-w * w * jolt[x] - 1.5 * w * jolt['v' + x]) * dt; jolt[x] += jolt['v' + x] * dt;
      most = Math.max(most, Math.abs(jolt[x]), Math.abs(jolt['v' + x]) / w);
    }
    jolt.on = most > 2e-4;
    if (!jolt.on) { q.fill(0); v.fill(0); jolt.z = jolt.p = jolt.r = jolt.vz = jolt.vp = jolt.vr = 0; }
  }

  // -------------------------------------------------------------- put it together
  update(now, dt, look = null) {
    this.now = now;
    this.crouch += (this.crouchGoal - this.crouch) * (1 - Math.exp(-dt * 7));
    this.guard += (this.guardGoal - this.guard) * (1 - Math.exp(-dt * 7));
    this.drive(dt);
    this.turn(dt);
    this.height(dt);
    this.lean(dt);
    for (const f of this.feet) if (f.down) f.pitch *= Math.exp(-dt * 26);
    const j = this.jump, own = this.act?.lower ? this.act.lower.weight(now - this.act.t) : 0;
    if (own > 0) this.scramble(own);
    else if (j && now > j.off && now <= j.land) this.fly();
    else {
      if (j && now > j.land && j.from[0]) {
        for (const f of this.feet) { f.down = true; f.z = 0; f.pitch = Math.min(f.pitch, 0.3); f.heel = 0; }
        j.from = [null, null];
        this.walking = false;
      }
      if (j && !j.scripted && !j.free && !j.prone && !j.gathered && now > j.off - 0.36) { j.gathered = true; this.gather(j.off); }
      const first = this.steps[0], early = first && now < first.t0 && !this.scripting;
      if (!early && (first || (j && now <= j.off && (j.scripted || j.gathered)))) { this.scripting = true; this.script(); }
      else { this.scripting = false; this.gait(dt); }
    }
    if (this.act && now - this.act.t > this.act.track.end) { this.act = null; this.rebase(0.3); }
    this.arms(dt, look);
    this.solve(dt);
  }
  solve(dt) {
    const { pose, rig } = this, q = pose.q;
    const bob = this.walking && !this.jump ? Math.hypot(this.vx, this.vy) : 0;
    const c = Math.cos(this.phase * 4 * Math.PI - 0.6), s2 = Math.sin(this.phase * 2 * Math.PI);
    const run = smooth((bob - 1.6) / 1.2);
    const { jolt } = this, z = this.z + jolt.z + (bob ? lerp(0.007, -0.022, run) * c * clamp(bob, 0, 1.4) : 0);
    const sway = 0.018 * s2 * clamp(bob, 0, 1) * (1 - run), cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    pose.root(this.x - sway * sy, this.y + sway * cy, z, this.yaw + 0.1 * s2 * run, this.pitch + jolt.p, this.roll + jolt.r + 0.035 * s2 * clamp(bob, 0, 1));
    for (let i = 0; i < UPPER; i++) q[12 + i] = clamp(this.u[i], rig.lo[12 + i], rig.hi[12 + i]);
    pose.forward(13, 29);
    this.touch(dt);
    const own = this.act?.lower ? this.act.lower.weight(this.now - this.act.t) : 0;
    if (own < 1) this.legs(dt);
    if (own > 0) this.lower(own);
    pose.forward(1, 12);
    if (own > 0) this.rest();
  }
  /** Bring the hands to the ball around the moment of contact. */
  touch(dt) {
    const a = this.act;
    if (!a?.hands) return;
    const { pose, base } = this, t = this.now - a.t;
    base.set(pose.q);
    for (const h of a.hands) {
      const w = t < h.from ? smooth(1 - (h.from - t) / h.in) : t > h.to ? smooth(1 - (t - h.to) / h.out) : 1;
      if (w <= 0) continue;
      const first = h.side ? V.R_ARM : V.L_ARM, side = h.side ? -1 : 1, g = h.goal(t);
      // Carry on from the last frame, except in a swing: there the written pose is the better first guess,
      // the last frame can lead the arm around the wrong side of the shoulder.
      if (h.q && !h.swing) for (let i = 0; i < 7; i++) pose.q[first + i] = h.q[i];
      h.q ??= new Float64Array(7);
      if (h.fore) h.miss = this.fore(pose, h.side, g, base, PULL * (1 - w) ** 2);
      else h.miss = reach(pose, first, 7, { link: h.side ? R_HAND : L_HAND, point: h.point ?? [PALM[0], PALM[1] * side, PALM[2]], at: g.at,
        axisA: [0, FACE[1] * side, 0], dirA: g.n, wA: h.wA ?? 0.5, axisB: [1, 0, 0], dirB: g.f, wB: g.f ? h.wB ?? 0.4 : 0 }, base, h.swing ? 0.004 + PULL * (1 - w) ** 2 : 0.004, 14);
      if (h.seen && !h.swing) { // never faster than a motor could follow
        const far = (h.fore ? 20 : 32) * dt;
        for (let i = 0; i < 7; i++) pose.q[first + i] = clamp(pose.q[first + i], h.q[i] - far, h.q[i] + far);
        pose.forward(first + 1, first + 7);
      }
      h.seen = true;
      for (let i = 0; i < 7; i++) h.q[i] = pose.q[first + i];
      if (w < 1) {
        for (let i = first; i < first + 7; i++) pose.q[i] = lerp(base[i], pose.q[i], w);
        pose.forward(first + 1, first + 7);
      }
    }
  }
  /** One half of a forearm platform: the forearm lies along `dir` with the ball at SPOT, then the hand goes to its partner. */
  fore(pose, side, { at, dir, palm, grip }, ref, pull = 0) {
    const first = side ? V.R_ARM : V.L_ARM, m = side ? -1 : 1;
    const miss = reach(pose, first, 5, { link: first + 5, point: [SPOT - 0.1, 0, 0], at, axisA: [0, -m, 0], dirA: palm, wA: 0.2, axisB: [1, 0, 0], dirB: dir, wB: 1.2 }, ref, 0.002 + pull, 14);
    pose.forward(first + 6, first + 7);
    reach(pose, first + 5, 2, { link: first + 7, point: [0.09, 0, 0], at: grip }, ref, 0.02, 8);
    return miss;
  }
  /** Legs from a written track (dives): the feet follow, so stepping can take over from there. */
  lower(w) {
    const { pose, rig, act } = this, v = act.lower.at(this.now - act.t);
    for (let i = 0; i < 12; i++) pose.q[i] = lerp(pose.q[i], clamp(v[i], rig.lo[i], rig.hi[i]), w);
    if (w < 1) return;
    pose.forward(1, 12);
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i], p = pose.point(i ? R_FOOT : L_FOOT, 0, 0, 0);
      f.x = p[0]; f.y = p[1]; f.z = Math.max(0, p[2] - SOLE); f.yaw = this.yaw; f.pitch = 0.8; f.down = false;
      f.t0 = this.now; f.t1 = this.now + 1;
    }
  }
  /** Out of a dive: once the knees are under the body, the feet are set down where they belong. */
  scramble(w) {
    const { now } = this, late = now - this.act.t > 0.4;
    if (!late || w === 1) { this.tucked = null; return; }
    for (const f of this.feet) {
      const h = this.home(f, this.x, this.y, this.yaw, 0.16);
      if (this.tucked !== this.act) f.lift(now, now + 0.17, 0.02);
      Object.assign(f.to, h);
      if (!f.down) f.swing(now);
    }
    this.tucked = this.act;
    this.walking = false;
  }
  /** Nothing goes through the floor. */
  rest() {
    const { pose } = this, p = [0, 0, 0];
    let low = 0;
    for (const [link, x, y, z] of SKIN) { pose.point(link, x, y, z, p); if (p[2] < low) low = p[2]; }
    if (low < 0) for (let i = 2; i < pose.T.length; i += 3) pose.T[i] -= low;
  }
  legs(dt) {
    const { pose } = this, hip = [0, 0, 0], ankle = [0, 0, 0];
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i], first = i ? V.R_HIP : V.L_HIP;
      pose.point(PELVIS, HIP[0], HIP[1] * f.side, HIP[2], hip);
      const cy = Math.cos(f.yaw), sy = Math.sin(f.yaw);
      // Roll onto the toes when the leg would be too long otherwise.
      let pitch = f.pitch;
      const place = (p) => {
        const c = Math.cos(p), s = Math.sin(p);
        const fx = p > 0 ? TOE - (TOE * c - SOLE * s) : 0, up = p > 0 ? TOE * s + SOLE * c : SOLE;
        ankle[0] = f.x + cy * fx; ankle[1] = f.y + sy * fx; ankle[2] = f.z + up;
        return Math.hypot(ankle[0] - hip[0], ankle[1] - hip[1], ankle[2] - hip[2]);
      };
      const least = Math.max(0, pitch);
      let want = 0;
      if (place(least) > LEG * 0.992 && (f.down || f.z < 0.03)) {
        let lo = least, hi = 0.9;
        for (let n = 0; n < 7; n++) { const m = (lo + hi) / 2; if (place(m) > LEG * 0.992) lo = m; else hi = m; }
        want = hi;
      }
      f.heel += clamp(want - f.heel, -9 * dt, 13 * dt);
      if (f.heel > least) pitch = f.heel;
      place(pitch);
      f.lifted = ankle[2] - f.z - SOLE;
      const cp = Math.cos(pitch), sp = Math.sin(pitch);
      const goal = this.legGoal ??= { point: [0, 0, 0], at: ankle, axisA: [0, 0, 1], dirA: [0, 0, 0], wA: 0.9, axisB: [1, 0, 0], dirB: [0, 0, 0], wB: 0.9 };
      goal.link = i ? R_FOOT : L_FOOT;
      goal.at = ankle;
      goal.dirA[0] = cy * sp; goal.dirA[1] = sy * sp; goal.dirA[2] = cp;
      goal.dirB[0] = cy * cp; goal.dirB[1] = sy * cp; goal.dirB[2] = -sp;
      const q = pose.q;
      if (q[first + 3] < 0.12) q[first + 3] = 0.12; // keep the knee on the forward side
      f.gap = reach(pose, first, 6, goal, NEUTRAL, 0.02, 10);
    }
  }
}

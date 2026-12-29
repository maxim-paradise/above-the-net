// Volleyball. Each skill is given the moment and the place of a touch and works backwards from there:
// when to take off, where the pelvis has to be, which hand or forearm surface meets the ball.
import { Pose, L_HAND, R_HAND, V } from '../rig.js';
import { Body, BALL, G, PALM, SPOT, clamp, herm, lerp, smooth } from './body.js';
import { flip, curve, Track, UPPER, READY, SPIKE, SPIKE_YAW, SPIKE_PITCH, SPIKE_ROLL, SERVE, SET, FEND, PLATFORM, DIVE, DIVE_PITCH, DIVE_LEGS, BLOCK, MOODS } from './poses.js';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const TWIST = 13 * 9, BEND = 14 * 9; // waist joints: where their link's axes are in Pose.R
const L_SHOULDER = V.L_ARM + 2, R_SHOULDER = V.R_ARM + 2; // links of the shoulder roll joints: the arms start here
const STANDING = 0.76, TALL = 0.765, TAKEOFF = 0.845; // pelvis height at rest, with straight legs and when the toes leave the floor
export const TOSS = 1.40625; // three beats from the toss to the serve
// The forearm platform: two straight arms that close towards the hands, the ball lies in the groove between them.
const CLOSE = 0.32, APART = 0.05, FORE = 0.031; // angle of each arm to the middle, half the gap under the ball, radius of a forearm
const DEPTH = Math.sqrt((BALL + FORE) ** 2 - APART ** 2), ARM = 0.184 + SPOT; // ball centre above the groove, shoulder to ball

/**
 * Where a platform is while the body carries it along by `go`. Under the ball it only slides lengthways:
 * the groove stays where it is, the forearms run through it. `off` lifts it along its normal.
 */
const slide = (at, n, go, u, off) => {
  const d = off - dot(go, n) * (1 - smooth(Math.abs(u) / 0.09));
  return at.map((k, i) => k + go[i] + n[i] * d);
};

export class Player extends Body {
  // -------------------------------------------------------------- hitting
  /** Where the palm is relative to the pelvis at the moment of contact, in the frame of the attack line. */
  anchor() {
    const key = this.left ? 'spikeL' : 'spikeR';
    if (this.rig[key]) return this.rig[key];
    const p = new Pose(this.rig), u = SPIKE.at(0), m = this.left ? -1 : 1, side = this.left ? 1 : -1;
    if (this.left) flip(u, u);
    p.root(0, 0, 0, SPIKE_YAW(0) * m, SPIKE_PITCH(0), SPIKE_ROLL(0) * m);
    for (let i = 0; i < UPPER; i++) p.q[12 + i] = u[i];
    p.forward();
    return (this.rig[key] = p.point(this.left ? L_HAND : R_HAND, PALM[0], PALM[1] * side, PALM[2]));
  }
  /**
   * Attack run, jump and hit. The palm meets a ball centred on `at` at time t.
   * `face`: direction of the run, `n`: unit vector from the palm to the ball centre.
   */
  spike({ t, at, face, n, speed = 7, glide = 1.1, track = SPIKE, name = 'spike', wait = false }) {
    const a = this.anchor(), c = Math.cos(face), s = Math.sin(face), m = this.left ? -1 : 1;
    const palm = at.map((k, i) => k - n[i] * BALL);
    const px = palm[0] - (a[0] * c - a[1] * s), py = palm[1] - (a[0] * s + a[1] * c), pz = palm[2] - a[2];
    const rise = Math.max(0.05, pz - TAKEOFF), up = (Math.sqrt(2 * G * rise + 0.09) - 0.3) / G, off = t - up;
    const L = this.left ? 1 : 0, R = 1 - L; // R is the foot on the hitting side
    const legs = [null, null], j = this.leap({ off, rise, legs });
    j.scripted = true;
    legs[L] = [{ t: t - 0.09, v: [-0.08, 0.1 * m, -0.6, 0.7] }, { t: t + 0.06, v: [0.07, 0.11 * m, -0.67, 0.45] }, { t: j.land, v: [0.07, 0.13 * m, -0.755, 0.2] }];
    legs[R] = [{ t: t - 0.09, v: [-0.22, -0.1 * m, -0.54, 1.0] }, { t: t + 0.06, v: [0.03, -0.11 * m, -0.65, 0.5] }, { t: j.land, v: [-0.03, -0.13 * m, -0.755, 0.2] }];
    j.meet = { t, x: px, y: py };
    this.move(px - glide * c * up, py - glide * s * up, { t: off, vx: glide * c * 1.25, vy: glide * s * 1.25, face });
    const hit = (this.swing = { at, n, speed });
    this.begin({
      name, t, flip: this.left, track, yaw: SPIKE_YAW, pitch: SPIKE_PITCH, roll: SPIKE_ROLL,
      hands: [{ side: this.left ? 0 : 1, from: 0, to: 0, in: 0.075, out: 0.055,
        swing: true, goal: (k) => ({ at: hit.at.map((v, i) => v + hit.n[i] * (Math.max(hit.speed * k, -0.22) - BALL)), n: hit.n }) }],
    });
    if (!wait) this.plant(off, face, m, L, R);
    return { off, land: j.land, x: px, y: py };
  }
  /** The hitter made up their mind: the palm turns to send the ball along n. */
  aim(n, speed, at) { Object.assign(this.swing, { n, speed, at }); }
  /** Footfalls of a run-up: hitting-side foot, other, long braking step, close. */
  plant(off, face, m, L, R) {
    const c = Math.cos(face), s = Math.sin(face), { x: tx, y: ty } = this.goal;
    const plan = [ // foot, lift, land, middle of stance (all before take-off), swing height
      [R, 1.12, 0.92, 0.74, 0.07], [L, 0.9, 0.62, 0.47, 0.1], [R, 0.56, 0.3, 0, 0.09], [L, 0.33, 0.15, 0, 0.07]];
    const times = [off - 0.74, off - 0.47].filter((t) => t > this.now), path = this.forecast(times);
    if (times.length === 1) path.unshift(null);
    this.steps = [];
    plan.forEach(([foot, lift, land, mid, h], i) => {
      let t0 = off - lift, t1 = off - land;
      if (t1 < this.now + 0.09) return;
      t0 = Math.max(t0, this.now);
      const side = foot === 0 ? 1 : -1;
      let x, y, yaw;
      if (i < 2) {
        const p = path[i];
        if (!p) return;
        x = p.x - s * 0.08 * side; y = p.y + c * 0.08 * side; yaw = face;
      } else { // both feet turn towards the hitting arm and stop the run
        yaw = face - (i === 2 ? 0.55 : 0.75) * m;
        const f = i === 2 ? 0.0 : 0.13, l = (i === 2 ? -0.13 : 0.12) * m;
        x = tx + c * f - s * l; y = ty + s * f + c * l;
      }
      this.steps.push({ foot, t0, t1, x, y, yaw, h, kick: i < 2 ? 0.55 : 0.4 });
    });
  }

  /** Stand with the ball between the palms until the serve. */
  hold(face = this.facing) {
    const { x, y } = this;
    this.facing = face;
    const c = Math.cos(face), s = Math.sin(face);
    this.begin({
      name: 'hold', t: this.now + 1.8, track: { start: -1.8, end: 1e9, at: (t, u) => SERVE.at(-2.4, u) },
      hands: this.cup(-1.4, 1e9, (k) => [this.x + c * 0.27, this.y + s * 0.27, this.z + 0.27 + 0.01 * Math.sin(this.now * 1.9 + this.seed * 2.1)]),
    });
    return [x + c * 0.27, y + s * 0.27, STANDING + 0.27];
  }
  /** Both palms on the sides of a ball that follows path(t). */
  cup(from, to, path, ins = 0.3, out = 0.09) {
    return [0, 1].map((side) => {
      const m = side ? -1 : 1;
      return { side, from, to, in: ins, out, wA: 0.6, goal: (k) => {
        const c = Math.cos(this.yaw), s = Math.sin(this.yaw), p = path(k), d = [s * 0.94 * m, -c * 0.94 * m, 0.34];
        return { at: [p[0] - d[0] * (BALL + 0.004), p[1] - d[1] * (BALL + 0.004), p[2] - d[2] * (BALL + 0.004)], n: d };
      } };
    });
  }
  /** Jump serve. Returns the path of the ball in the hands, valid until t - TOSS. */
  serve({ t, at, face, n, speed = 7, start, toss = TOSS, glide = 1.35 }) {
    const c = Math.cos(face), s = Math.sin(face), release = t - toss, x0 = start?.x ?? this.x, y0 = start?.y ?? this.y;
    const a = [x0 + c * 0.27, y0 + s * 0.27, STANDING + 0.27], low = [x0 + c * 0.25, y0 + s * 0.25, 0.82], top = [x0 + c * 0.33, y0 + s * 0.33, 1.36];
    const v = [(at[0] - top[0]) / toss, (at[1] - top[1]) / toss, (at[2] - top[2]) / toss + 0.5 * G * toss];
    const dip = 0.34, throwing = 0.2, bottom = release - throwing;
    const ball = (now) => a.map((_, i) => now < bottom ? herm(now - bottom + dip, dip, a[i], 0, low[i], 0) : now <= release
      ? herm(now - bottom, throwing, low[i], 0, top[i], v[i]) : top[i] + v[i] * (now - release) - (i === 2 ? 0.5 * G * (now - release) ** 2 : 0));
    const out = this.spike({ t, at, face, n, speed, glide, track: SERVE, name: 'serve', wait: true });
    const run = { ...this.goal }, m = this.left ? -1 : 1;
    this.move(x0, y0, { face });
    this.steps = [];
    this.later = { t: release + 0.1, go: () => { Object.assign(this.goal, run); this.plant(out.off, face, m, this.left ? 1 : 0, this.left ? 0 : 1); } };
    this.act.ease = 0.4;
    this.act.hands.push(...this.cup(release - t - 0.75, release - t, (k) => ball(k + t), 0.35, 0.07));
    const level = curve([-2.4, 0.76], [release - t - throwing, 0.62], [release - t, 0.775], [-1.1, 0.72], [-0.8, 0.7]);
    this.act.level = (k) => (k < -0.9 ? level(k) : null);
    return { ...out, release, ball };
  }

  // -------------------------------------------------------------- overhead set
  /** `at`: centre of the ball where it turns round at time t; `to`: unit vector it leaves along. */
  set({ t, at, to, face, ball }) {
    const c = Math.cos(face), s = Math.sin(face), jump = at[2] > 1.56, back = to[0] * c + to[1] * s < 0 ? 1 : 0;
    const front = back ? 0.06 : 0.15, px = at[0] - c * front, py = at[1] - s * front;
    const stand = jump ? at[2] - 0.74 : clamp(at[2] - 0.745, 0.5, 0.772);
    const aim = [0, 1, 2].map((i) => to[i] * 0.55 + (i === 2 ? 0.45 : 0)), len = Math.hypot(...aim);
    const hands = [0, 1].map((side) => {
      const m = side ? -1 : 1, off = [0, 1, 2].map((i) => (-s * (i === 0) + c * (i === 1)) * 0.8 * m - (aim[i] / len) * 0.6), l = Math.hypot(...off);
      const n = off.map((k) => -k / l);
      return { side, from: -0.045, to: 0.045, in: 0.26, out: 0.12, wA: 0.55, wB: 0.12, goal: (k) => {
        const p = ball(clamp(k, -0.045, 0.07) + t);
        return { at: p.map((v, i) => v - n[i] * (BALL + 0.012)), n, f: [-c * 0.2, -s * 0.2, 0.98] };
      } };
    });
    let info = {};
    if (jump) {
      const rise = Math.max(0.03, stand - TAKEOFF), up = (Math.sqrt(2 * G * rise + 0.09) - 0.3) / G, off = t - up, m = 0.12;
      const j = this.leap({ off, rise, dip: 0.6, legs: (land) => [1, -1].map((q) => [{ t, v: [-0.06, m * q, -0.7, 0.75] }, { t: land, v: [0, 0.13 * q, -0.755, 0.25] }]) });
      j.meet = { t, x: px, y: py };
      this.move(px, py, { t: off, face });
      info = { off, land: j.land };
    } else this.move(px, py, { t: t - 0.1, face });
    this.begin({ name: 'set', t, track: SET, ease: 0.3, hands, back,
      level: jump ? null : curve([-0.62, 0.7], [-0.12, stand - 0.07], [0, stand - 0.02], [0.14, 0.79], [0.4, 0.765]),
      pitch: curve([-0.62, 0.04], [-0.1, back ? -0.06 : 0], [0.12, back ? -0.26 : 0.03], [0.5, 0]) });
    return { ...info, x: px, y: py };
  }

  // -------------------------------------------------------------- forearm pass
  /** Axes of a platform with its normal near n: f runs down the arms, q points to the left arm. */
  plane(n, face, least = 0.12, most = 1.05) {
    const c = Math.cos(face), s = Math.sin(face), ahead = n[0] * c + n[1] * s, left = -n[0] * s + n[1] * c;
    const tilt = clamp(Math.atan2(ahead, n[2]), least, most), roll = clamp(Math.atan2(left, Math.hypot(ahead, n[2])), -0.42, 0.42);
    const f = [Math.cos(tilt) * c, Math.cos(tilt) * s, -Math.sin(tilt)], up = [Math.sin(tilt) * c, Math.sin(tilt) * s, Math.cos(tilt)], cr = Math.cos(roll), sr = Math.sin(roll);
    return { n: [up[0] * cr - s * sr, up[1] * cr + c * sr, up[2] * cr], q: [-s * cr - up[0] * sr, c * cr - up[1] * sr, -up[2] * sr], f, tilt, roll };
  }
  /** Goals for one forearm and its hand when the ball centre is at p. */
  groove(side, p, { n, f, q }) {
    const m = side ? -1 : 1, c = Math.cos(CLOSE), s = Math.sin(CLOSE) * m;
    return {
      at: p.map((k, i) => k - n[i] * DEPTH + q[i] * APART * m),
      dir: f.map((k, i) => k * c - q[i] * s),
      palm: n.map((k, i) => k * 0.8 - q[i] * 0.6 * m),
      grip: p.map((k, i) => k - n[i] * (DEPTH + 0.03 + 0.021 * m) + f[i] * 0.148 + q[i] * 0.012 * m),
    };
  }
  /** Twist and bend the waist until the line of the shoulders runs along q. */
  square(g, q) {
    const { R, T } = g, a = L_SHOULDER * 3, b = R_SHOULDER * 3, s = [T[a] - T[b], T[a + 1] - T[b + 1], T[a + 2] - T[b + 2]], l = Math.hypot(...s);
    const w = cross(s, q).map((k) => k / l), flat = (x) => { const d = dot(x, q); return x.map((k, i) => k - q[i] * d); };
    const u = flat([R[TWIST + 2], R[TWIST + 5], R[TWIST + 8]]), v = flat([R[BEND], R[BEND + 3], R[BEND + 6]]);
    const uu = dot(u, u) + 1e-3, vv = dot(v, v) + 1e-3, uv = dot(u, v), uw = dot(u, w), vw = dot(v, w), det = uu * vv - uv * uv;
    g.q[12] = clamp(g.q[12] + (uw * vv - vw * uv) / det, -0.6, 0.6);
    g.q[13] = clamp(g.q[13] + (vw * uu - uw * uv) / det, -0.45, 0.45);
  }
  /**
   * The posture behind a platform: straight arms from the shoulders to the ball at p.
   * Legs and back find a height that suits a platform with the normal n. With `z` the body is where a
   * flight has brought it (a dive), and the slope of the arms gives way instead.
   */
  brace(p, n, face, { waist = 0.34, z = null, lean = 0.3 } = {}) {
    const g = (this.scratch ??= new Pose(this.rig)), a = L_SHOULDER * 3, b = R_SHOULDER * 3, along = ARM * Math.cos(CLOSE), mid = [0, 0, 0], free = z === null;
    let axes = this.plane(n, face), miss = 0, hips = 0;
    g.q.set(PLATFORM, 12); g.q[14] = waist;
    const settle = (last) => {
      hips = free ? -axes.roll * 0.35 : 0;
      g.root(0, 0, 0, face, lean, hips);
      g.forward(13, 24);
      for (let k = 0; k < 3; k++) mid[k] = (g.T[a + k] + g.T[b + k]) / 2;
      if (last) return;
      this.square(g, axes.q);
      if (free) {
        z = p[2] - axes.n[2] * DEPTH - axes.f[2] * along - mid[2];
        lean = clamp(0.24 + (0.63 - z) * 1.7, 0.12, 0.8);
      }
      if (!free || z > TALL) { // the body cannot follow: how steep do the arms have to be to reach the ball from here?
        z = Math.min(z, TALL);
        const tilt = Math.asin(clamp((z + mid[2] - p[2]) / Math.hypot(along, DEPTH), -1, 1)) + Math.atan2(DEPTH, along), c = Math.cos(axes.roll);
        axes = this.plane([Math.sin(tilt) * Math.cos(face) * c - Math.sin(face) * Math.sin(axes.roll), Math.sin(tilt) * Math.sin(face) * c + Math.cos(face) * Math.sin(axes.roll), Math.cos(tilt) * c], face, 0.02, 1.35);
      }
    };
    for (let round = 0; round < 3; round++) { // the shoulder joints move when the arms do, so go round again
      for (let i = 0; i < 4; i++) settle(false);
      settle(true);
      if (free) z = clamp(p[2] - axes.n[2] * DEPTH - axes.f[2] * along - mid[2], 0.38, TALL);
      g.root(p[0] - axes.n[0] * DEPTH - axes.f[0] * along - mid[0], p[1] - axes.n[1] * DEPTH - axes.f[1] * along - mid[1], z, face, lean, hips);
      g.forward(13, 29);
      const ref = Float64Array.from(g.q);
      miss = 0;
      for (let side = 0; side < 2; side++) miss = Math.max(miss, this.fore(g, side, this.groove(side, p, axes), ref));
    }
    return { x: g.T[0], y: g.T[1], z, lean, roll: hips, axes, miss, u: Float64Array.from(g.q.subarray(12, 29)) };
  }
  /** IK orders for both arms: the platform goes where `path` says the ball lies on it. The posture that was planned is the first guess. */
  forearms({ u: plan, axes }, when, path) {
    return [0, 1].map((side) => ({ side, fore: true, seen: true, q: Float64Array.from(plan.subarray(3 + 7 * side, 10 + 7 * side)), ...when, goal: (u) => this.groove(side, path(u), axes) }));
  }
  /**
   * `at`: centre of the ball where it turns round, `n`: the way the forearms push it, `v`: how it comes in.
   * A soft ball is lifted with the legs; a hard one is taken: arms, back and knees give way under it.
   */
  pass({ t, at, n, face, ball, v = [0, 0, -5] }) {
    const b = this.brace(at, n, face), { axes } = b, power = clamp((Math.hypot(...v) - 5.5) / 8, 0, 1), soft = 1 - power;
    const meet = 0.01 + 0.018 * power, sink = 0.25 + 0.75 * power; // the arms wait a little higher, then go down with the ball
    const offset = (u) => { // of the platform along its normal
      const p = ball(clamp(u, -0.02, 0.06) + t), d = (p[0] - at[0]) * axes.n[0] + (p[1] - at[1]) * axes.n[1] + (p[2] - at[2]) * axes.n[2];
      return u < 0 ? clamp(d, 0, meet) : Math.min(clamp(d, 0, 0.1) * soft, 0.09) - sink * 0.05 * Math.exp(-11 * u) * Math.sin(16 * u);
    };
    const run = this.arrive(b.x, b.y, t, face);
    const hands = this.forearms(b, { from: -0.09, to: 0.05, in: 0.2, out: 0.18 }, (u) => slide(at, axes.n, [run[0] * u, run[1] * u, 0], u, offset(u)));
    const arms = (lift, back = 0) => { const u = Float64Array.from(b.u); u[2] += back; u[3] += lift; u[10] += lift; return u; };
    const track = new Track([[-0.52, READY], [-0.25, arms(0.2, -0.06)], [-0.07, arms(0.03)], [0, b.u], [0.1, arms(0.08 * power - 0.16 * soft, -0.08 * soft + 0.05 * power)], [0.27, arms(-0.1 * power - 0.2 * soft, -0.14)], [0.64, READY]]);
    this.begin({ name: 'pass', t, track, ease: clamp((t - this.now) * 0.8, 0.12, 0.3), hands,
      level: curve([-0.5, lerp(b.z, 0.7, 0.35)], [-0.1, b.z - 0.028 * soft], [0, b.z], [0.11, Math.min(b.z + 0.07 * soft - 0.03 * power, 0.77)], [0.3, Math.min(b.z + 0.08, 0.75)], [0.5, 0.74]),
      pitch: curve([-0.5, b.lean * 0.7], [-0.07, b.lean], [0.02, b.lean], [0.13, b.lean * (0.72 + 0.2 * power)], [0.62, 0.08]),
      roll: curve([-0.4, 0], [-0.07, b.roll], [0.08, b.roll], [0.4, 0]) });
    this.crouchGoal = clamp((0.74 - b.z) / 0.16, 0.2, 1);
    return { x: b.x, y: b.y, z: b.z, miss: b.miss };
  }

  /** No time for a platform and the ball comes at the head: both palms go up in front of it. */
  fend({ t, at, n, face }) {
    const x = at[0] - Math.cos(face) * 0.3, y = at[1] - Math.sin(face) * 0.3, push = [n[0] * 0.8, n[1] * 0.8, Math.max(n[2], 0.3)], l = Math.hypot(...push);
    this.move(x, y, { t: t - 0.03, face });
    this.begin({ name: 'fend', t, track: FEND, ease: clamp((t - this.now) * 0.8, 0.1, 0.25),
      hands: this.wall({ at, n: push.map((k) => k / l) }).map((h) => ({ ...h, from: -0.03, in: 0.16, out: 0.2 })),
      level: curve([-0.4, 0.74], [0, clamp(at[2] - 0.5, 0.62, 0.75)], [0.16, 0.68], [0.6, 0.755]), pitch: curve([-0.4, 0.06], [0, -0.04], [0.12, -0.12], [0.6, 0.02]) });
    return { x, y };
  }

  // -------------------------------------------------------------- dive
  /** Throw the body at a ball that is too far to walk to: low and flat, so the forearms slide in under it. */
  dive({ t, at, n, face, ball, speed = 2.9 }) {
    const c = Math.cos(face), s = Math.sin(face), fly = 0.3, top = 0.6, vz = 0.5, fall = (k) => top + vz * (k + fly) - 0.5 * G * (k + fly) ** 2;
    const z = fall(0), lean = DIVE_PITCH(0), waist = -0.14;
    const left = clamp(-n[0] * s + n[1] * c, -0.4, 0.4), b = this.brace(at, [c * 0.5 - s * left, s * 0.5 + c * left, 0.8], face, { waist, z, lean }), { axes } = b;
    const hands = this.forearms(b, { from: -0.06, to: 0.04, in: 0.16, out: 0.12 }, (u) =>
      slide(at, axes.n, [c * speed * u, s * speed * u, Math.max(fall(u), 0.12) - z], u, u < 0 ? 0.01 : -0.03 * Math.sin(Math.min(u * 16, 1.5))));
    const reach = (lift) => { const u = Float64Array.from(b.u); u[3] += lift; u[10] += lift; return u; }, late = DIVE.t.map((k, i) => [k, DIVE.v[i]]).filter(([k]) => k > 0.1);
    const track = new Track([[-0.55, READY], [-0.3, DIVE.v[1]], [-0.1, reach(-0.12)], [0, b.u], [0.06, reach(0.05)], ...late]);
    this.move(b.x - c * speed * fly, b.y - s * speed * fly, { t: t - fly, vx: c * speed, vy: s * speed, face });
    this.jump = { off: t - fly, land: t + 0.06, meet: { t, x: b.x, y: b.y }, prone: true, legs: [], from: [null, null] };
    this.skid = { from: t + 0.06, to: t + 0.95, mu: 7.5 };
    const rise = curve([0.06, 0.12], [0.5, 0.12], [0.8, 0.27], [1.02, 0.42], [1.35, 0.6], [1.7, 0.72]), before = curve([-0.55, 0.62], [-fly, top]);
    const level = (k) => (k < -fly ? before(k) : k < 0.06 ? Math.max(0.12, fall(k)) : rise(k));
    const lower = { at: (k) => DIVE_LEGS.at(k), weight: (k) => smooth((k + fly) / 0.12) * (1 - smooth((k - 0.86) / 0.2)) };
    this.begin({ name: 'dive', t, track, ease: 0.2, pitch: DIVE_PITCH, level, lower, hands });
    this.steps = [];
    return { x: b.x, y: b.y, free: t + 1.35, miss: b.miss };
  }

  // -------------------------------------------------------------- block
  /** Two-foot jump with both arms over the tape. `x`: where the palms are at time t, `reach`: how high. */
  block({ t, x, y, face, reach: high = 1.84, ball = null, hang = 0.06 }) {
    const c = Math.cos(face), px = x - c * 0.2, rise = Math.max(0.05, high - 0.735 - TAKEOFF), top = t + hang;
    const up = (Math.sqrt(2 * G * rise + 0.09) - 0.3) / G, off = top - up;
    const tuck = (land) => [1, -1].map((m) => [{ t: top - 0.05, v: [-0.1, 0.11 * m, -0.69, 0.7] }, { t: land, v: [0, 0.13 * m, -0.755, 0.22] }]);
    const j = this.leap({ off, rise, dip: 0.6, legs: tuck });
    j.meet = { t: top, x: px, y };
    this.move(px, y, { t: Math.max(off - 0.02, this.now + 0.05), face });
    const act = this.begin({ name: 'block', t, track: BLOCK, ease: 0.2, pitch: curve([-0.62, 0.06], [-0.2, 0.02], [0, 0.03], [0.1, 0.09], [0.4, 0.05]) });
    if (ball) act.hands = this.wall(ball);
    return { off, land: j.land, act };
  }
  /** Palms that close on a ball centred on `at`, facing along n. */
  wall({ at, n }) {
    return [0, 1].map((side) => ({ side, from: 0, to: 0.02, in: 0.07, out: 0.1, wA: 0.4, goal: () => {
      const m = (side ? -1 : 1) * 0.075, l = [-Math.sin(this.yaw) * m, Math.cos(this.yaw) * m, 0];
      return { at: at.map((v, i) => v - n[i] * (BALL + 0.004) + l[i]), n };
    } }));
  }

  // -------------------------------------------------------------- between rallies
  mood(name, delay = 0) {
    const m = MOODS[name], t = this.now + delay;
    if (m.hop && !this.jump) Object.assign(this.leap({ off: t + m.hop - 0.16, rise: 0.09, dip: 0.66, legs: (land) => [1, -1].map((k) => [{ t: t + m.hop, v: [-0.05, 0.12 * k, -0.72, 0.6] }, { t: land, v: [0, 0.13 * k, -0.755, 0.2] }]) }), { free: true });
    this.begin({ name, t, track: m.track, ease: 0.3, pitch: m.pitch, mood: true });
  }
  /** Split step: a tiny hop just before the opponent hits, so the legs are loaded. */
  hop(t) {
    if (this.jump || this.act || t - 0.4 < this.now) return;
    this.leap({ off: t - 0.1, rise: 0.012, dip: 0.66, legs: (land) => [1, -1].map((k) => [{ t: land, v: [0, 0.19 * k, -0.755, 0.2] }]) }).free = true;
  }
  update(now, dt, look) {
    if (this.later && now >= this.later.t) {
      const { go } = this.later;
      this.later = null;
      go();
    }
    super.update(now, dt, look);
  }
}

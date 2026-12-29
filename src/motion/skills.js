// Volleyball. Each skill is given the moment and the place of a touch and works backwards from there:
// when to take off, where the pelvis has to be, which hand or forearm surface meets the ball.
import { Pose, L_HAND, R_HAND, V } from '../rig.js';
import { Body, BALL, G, PALM, clamp, herm, lerp, smooth } from './body.js';
import { flip, curve, UPPER, SPIKE, SPIKE_YAW, SPIKE_PITCH, SPIKE_ROLL, SERVE, SET, PASS, DIVE, DIVE_PITCH, DIVE_LEGS, BLOCK, MOODS } from './poses.js';

const L_SHOULDER = V.L_ARM + 1, R_SHOULDER = V.R_ARM + 1;
const STANDING = 0.76, TAKEOFF = 0.845; // pelvis height at rest and when the toes leave the floor
export const TOSS = 1.40625; // three beats from the toss to the serve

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
  serve({ t, at, face, n, speed = 7, start }) {
    const c = Math.cos(face), s = Math.sin(face), release = t - TOSS, x0 = start?.x ?? this.x, y0 = start?.y ?? this.y;
    const a = [x0 + c * 0.27, y0 + s * 0.27, STANDING + 0.27], low = [x0 + c * 0.25, y0 + s * 0.25, 0.82], top = [x0 + c * 0.33, y0 + s * 0.33, 1.36];
    const v = [(at[0] - top[0]) / TOSS, (at[1] - top[1]) / TOSS, (at[2] - top[2]) / TOSS + 0.5 * G * TOSS];
    const dip = 0.34, throwing = 0.2, bottom = release - throwing;
    const ball = (now) => a.map((_, i) => now < bottom ? herm(now - bottom + dip, dip, a[i], 0, low[i], 0) : now <= release
      ? herm(now - bottom, throwing, low[i], 0, top[i], v[i]) : top[i] + v[i] * (now - release) - (i === 2 ? 0.5 * G * (now - release) ** 2 : 0));
    const out = this.spike({ t, at, face, n, speed, glide: 1.35, track: SERVE, name: 'serve', wait: true });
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
  /** Middle of the shoulders relative to the pelvis for a given lean of the pelvis and waist. */
  shoulders(pitch, waist) {
    const p = (this.scratch ??= new Pose(this.rig));
    p.root(0, 0, 0, 0, pitch, 0);
    p.q[12] = p.q[13] = 0; p.q[14] = waist;
    p.forward(13, 23);
    const a = L_SHOULDER * 3, b = R_SHOULDER * 3;
    return [(p.T[a] + p.T[b]) / 2, (p.T[a + 2] + p.T[b + 2]) / 2];
  }
  /** Straight arms joined into a platform that slopes down by `tilt`: where the palms are, and the shoulder angle. */
  platform(pitch, tilt) {
    const p = (this.scratch ??= new Pose(this.rig)), u = PASS.at(0), d = [0, 0, 0];
    p.root(0, 0, 0, 0, pitch, 0);
    for (let i = 0; i < UPPER; i++) p.q[12 + i] = u[i];
    for (let i = 0; ; i++) {
      p.forward(13, 29);
      p.dir(L_HAND, 1, 0, 0, d);
      const l = p.point(L_HAND, PALM[0], PALM[1], 0), r = p.point(R_HAND, PALM[0], -PALM[1], 0), apart = (l[1] - r[1]) / 2;
      if (i === 4) return { x: (l[0] + r[0]) / 2, z: (l[2] + r[2]) / 2, apart, lift: p.q[V.L_ARM] - u[3], spread: p.q[V.L_ARM + 1] - u[4] };
      const more = Math.atan2(-d[2], d[0]) - tilt, wide = (0.038 - apart) / 0.45;
      p.q[V.L_ARM] -= more; p.q[V.R_ARM] -= more;
      p.q[V.L_ARM + 1] += wide; p.q[V.R_ARM + 1] -= wide;
    }
  }
  /** `n`: unit normal of the platform, from the forearms to the ball centre. */
  pass({ t, at, n, face, ball }) {
    const c = Math.cos(face), s = Math.sin(face);
    const tilt = clamp(Math.atan2(n[0] * c + n[1] * s, n[2]), 0.12, 1.0), side = clamp(-n[0] * s + n[1] * c, -0.35, 0.35);
    // Forearms run from the elbows forward and down, at right angles to the platform normal.
    const f = [Math.cos(tilt) * c, Math.cos(tilt) * s, -Math.sin(tilt)];
    const up = [Math.sin(tilt) * c - side * s, Math.sin(tilt) * s + side * c, Math.cos(tilt)], l = Math.hypot(...up);
    const nn = up.map((k) => k / l), across = [nn[1] * f[2] - nn[2] * f[1], nn[2] * f[0] - nn[0] * f[2], nn[0] * f[1] - nn[1] * f[0]];
    const mid = at.map((k, i) => k - nn[i] * (BALL + 0.032) + f[i] * 0.15); // between the palms
    let lean = 0.16, a, z;
    for (let i = 0; i < 6; i++) { a = this.platform(lean, tilt); z = mid[2] - a.z; lean = clamp(0.16 + (0.62 - z) * 1.7, 0.1, 0.72); }
    const px = mid[0] - c * a.x, py = mid[1] - s * a.x;
    z = clamp(z, 0.4, 0.765);
    const hands = [0, 1].map((k) => {
      const m = k ? -1 : 1;
      return { side: k, from: -0.1, to: 0.03, in: 0.24, out: 0.2, wA: 0.2, wB: 0.35, goal: (u) => {
        const b = ball(clamp(u, -0.02, 0.05) + t), d = (b[0] - at[0]) * nn[0] + (b[1] - at[1]) * nn[1] + (b[2] - at[2]) * nn[2], lift = u > 0 ? clamp(d, 0, 0.09) : 0;
        return { at: mid.map((v, i) => v + nn[i] * lift + across[i] * a.apart * m), n: across.map((v) => -v * m), f };
      } };
    });
    this.move(px, py, { t: t - 0.05, face });
    this.begin({ name: 'pass', t, track: PASS, ease: 0.3, hands, lift: a.lift, spread: a.spread,
      level: curve([-0.5, lerp(z, 0.7, 0.4)], [-0.08, z - 0.02], [0, z], [0.14, Math.min(z + 0.07, 0.77)], [0.4, 0.74]),
      pitch: curve([-0.5, lean * 0.7], [-0.06, lean], [0.02, lean], [0.16, lean * 0.6], [0.62, 0.08]) });
    this.crouchGoal = clamp((0.74 - z) / 0.16, 0.2, 1);
    return { x: px, y: py, z, apart: a.apart };
  }

  // -------------------------------------------------------------- dive
  /** Throw the body at a ball that is too far to walk to. */
  dive({ t, at, n, face, ball, speed = 2.9 }) {
    const c = Math.cos(face), s = Math.sin(face), fly = 0.3, top = 0.6, vz = 0.86;
    const z = clamp(top + vz * fly - 0.5 * G * fly * fly, 0.2, 0.6), lean = DIVE_PITCH(0), sh = this.shoulders(lean, -0.2);
    const px = at[0] - c * (sh[0] + 0.3), py = at[1] - s * (sh[0] + 0.3), t0 = t - fly;
    const nn = [n[0] * 0.4 + c * 0.15, n[1] * 0.4 + s * 0.15, 0.9], l = Math.hypot(...nn);
    for (let i = 0; i < 3; i++) nn[i] /= l;
    const q = [-s, c, 0], f = [c * 0.97, s * 0.97, -0.12];
    const hands = [0, 1].map((k) => ({ side: k, from: -0.03, to: 0.02, in: 0.17, out: 0.1, wA: 0.3, wB: 0.4,
      goal: (u) => ({ at: at.map((v, i) => v - nn[i] * (BALL + 0.03) + q[i] * 0.035 * (k ? -1 : 1) + f[i] * 0.05 + (i < 2 && u > 0 ? [c, s][i] * speed * u : 0)), n: q.map((v) => -v * (k ? -1 : 1)), f }) }));
    this.move(px - c * speed * fly, py - s * speed * fly, { t: t0, vx: c * speed, vy: s * speed, face });
    this.jump = { off: t0, land: t + 0.09, meet: { t, x: px, y: py }, prone: true, legs: [], from: [null, null] };
    this.skid = { from: t + 0.09, to: t + 0.95, mu: 7.5 };
    const level = (k) => k < 0.11 ? Math.max(0.12, top + vz * (k + fly) - 0.5 * G * (k + fly) ** 2) : rise(k), rise = curve([0.11, 0.12], [0.5, 0.12], [0.8, 0.27], [1.02, 0.42], [1.35, 0.6], [1.7, 0.72]);
    const before = curve([-0.55, 0.62], [-fly, top]);
    const lower = { at: (k) => DIVE_LEGS.at(k), weight: (k) => smooth((k + fly) / 0.12) * (1 - smooth((k - 0.86) / 0.2)) };
    this.begin({ name: 'dive', t, track: DIVE, ease: 0.2, pitch: DIVE_PITCH, level: (k) => (k < -fly ? before(k) : level(k)), lower, hands });
    this.steps = [];
    return { x: px, y: py, free: t + 1.35 };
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
    this.begin({ name, t, track: m.track, ease: 0.3, pitch: m.pitch });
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

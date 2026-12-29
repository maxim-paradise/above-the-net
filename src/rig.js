// Unitree G1 kinematics: forward kinematics and damped least-squares IK on the real joint tree.
// No three.js here, so the match, the motion and the tests all run in plain Node.

export const V = {
  L_HIP: 0, R_HIP: 6, WAIST: 12, L_ARM: 15, R_ARM: 22, // first joint of each limb in q
};
// Body index = joint index + 1. The pelvis is body 0.
export const PELVIS = 0, L_FOOT = 6, R_FOOT = 12, TORSO = 15, L_FOREARM = 19, L_HAND = 22, R_FOREARM = 26, R_HAND = 29;
export const LINKS = 30, JOINTS = 29;

export class Rig {
  constructor(meta) {
    const b = meta.bodies;
    this.names = b.map((x) => x.joint || x.name);
    this.parent = Int8Array.from(b, (x) => x.parent);
    this.pos = new Float64Array(LINKS * 3);
    this.rest = new Float64Array(LINKS * 9);
    this.plain = new Uint8Array(LINKS); // rest rotation is identity
    this.axis = new Uint8Array(LINKS);
    this.lo = new Float64Array(JOINTS);
    this.hi = new Float64Array(JOINTS);
    this.mass = Float64Array.from(b, (x) => x.mass);
    this.com = new Float64Array(LINKS * 3);
    b.forEach((x, i) => {
      this.pos.set(x.pos, i * 3);
      this.com.set(x.com, i * 3);
      const [w, i1, j, k] = x.quat;
      this.plain[i] = Math.abs(w) > 0.9999999 ? 1 : 0;
      quatToMat(this.rest, i * 9, i1, j, k, w);
      if (i) {
        this.axis[i] = x.axis.indexOf(1);
        [this.lo[i - 1], this.hi[i - 1]] = x.range;
      }
    });
    // The real elbow bends 30 degrees past straight. It looks broken and traps the IK, so stop at straight.
    for (const j of [V.L_ARM + 3, V.R_ARM + 3]) this.hi[j] = Math.min(this.hi[j], 1.53);
    this.totalMass = this.mass.reduce((a, c) => a + c, 0);
    this.index = Object.fromEntries(this.names.slice(1).map((n, i) => [n, i]));
  }
}

export function quatToMat(m, o, x, y, z, w) {
  const n = 1 / Math.hypot(x, y, z, w);
  x *= n; y *= n; z *= n; w *= n;
  m[o] = 1 - 2 * (y * y + z * z); m[o + 1] = 2 * (x * y - w * z); m[o + 2] = 2 * (x * z + w * y);
  m[o + 3] = 2 * (x * y + w * z); m[o + 4] = 1 - 2 * (x * x + z * z); m[o + 5] = 2 * (y * z - w * x);
  m[o + 6] = 2 * (x * z - w * y); m[o + 7] = 2 * (y * z + w * x); m[o + 8] = 1 - 2 * (x * x + y * y);
}

/** Row-major rotation from yaw (z), then pitch (y), then roll (x). */
export function eulerToMat(m, o, yaw, pitch, roll) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cr = Math.cos(roll), sr = Math.sin(roll);
  m[o] = cy * cp; m[o + 1] = cy * sp * sr - sy * cr; m[o + 2] = cy * sp * cr + sy * sr;
  m[o + 3] = sy * cp; m[o + 4] = sy * sp * sr + cy * cr; m[o + 5] = sy * sp * cr - cy * sr;
  m[o + 6] = -sp; m[o + 7] = cp * sr; m[o + 8] = cp * cr;
}

/** Joint angles plus world transforms of all 30 links of one robot. */
export class Pose {
  constructor(rig) {
    this.rig = rig;
    this.q = new Float64Array(JOINTS);
    this.R = new Float64Array(LINKS * 9);
    this.T = new Float64Array(LINKS * 3);
    this.R[0] = this.R[4] = this.R[8] = 1;
  }
  root(x, y, z, yaw, pitch, roll) {
    this.T[0] = x; this.T[1] = y; this.T[2] = z;
    eulerToMat(this.R, 0, yaw, pitch, roll);
  }
  /** The same with the turn as a unit quaternion. */
  turn(x, y, z, qx, qy, qz, qw) {
    this.T[0] = x; this.T[1] = y; this.T[2] = z;
    quatToMat(this.R, 0, qx, qy, qz, qw);
  }
  /** Update links first..last (body indices). Parents must be current. */
  forward(first = 1, last = LINKS - 1) {
    const { rig, R, T, q } = this;
    for (let i = first; i <= last; i++) {
      const p = rig.parent[i] * 9, t = rig.parent[i] * 3, o = i * 9, k = i * 3;
      const x = rig.pos[k], y = rig.pos[k + 1], z = rig.pos[k + 2];
      T[k] = T[t] + R[p] * x + R[p + 1] * y + R[p + 2] * z;
      T[k + 1] = T[t + 1] + R[p + 3] * x + R[p + 4] * y + R[p + 5] * z;
      T[k + 2] = T[t + 2] + R[p + 6] * x + R[p + 7] * y + R[p + 8] * z;
      if (rig.plain[i]) for (let j = 0; j < 9; j++) R[o + j] = R[p + j];
      else {
        const m = rig.rest;
        for (let r = 0; r < 9; r += 3)
          for (let c = 0; c < 3; c++)
            R[o + r + c] = R[p + r] * m[o + c] + R[p + r + 1] * m[o + 3 + c] + R[p + r + 2] * m[o + 6 + c];
      }
      // Turning about a principal axis only mixes the two other columns.
      const s = Math.sin(q[i - 1]), c = Math.cos(q[i - 1]);
      const a = (rig.axis[i] + 1) % 3, b = (rig.axis[i] + 2) % 3;
      for (let r = 0; r < 9; r += 3) {
        const u = R[o + r + a], v = R[o + r + b];
        R[o + r + a] = u * c + v * s;
        R[o + r + b] = v * c - u * s;
      }
    }
  }
  /** World position of a point given in a link's frame. */
  point(link, x, y, z, out = [0, 0, 0]) {
    const o = link * 9, k = link * 3, { R, T } = this;
    out[0] = T[k] + R[o] * x + R[o + 1] * y + R[o + 2] * z;
    out[1] = T[k + 1] + R[o + 3] * x + R[o + 4] * y + R[o + 5] * z;
    out[2] = T[k + 2] + R[o + 6] * x + R[o + 7] * y + R[o + 8] * z;
    return out;
  }
  /** World direction of a vector given in a link's frame. */
  dir(link, x, y, z, out = [0, 0, 0]) {
    const o = link * 9, { R } = this;
    out[0] = R[o] * x + R[o + 1] * y + R[o + 2] * z;
    out[1] = R[o + 3] * x + R[o + 4] * y + R[o + 5] * z;
    out[2] = R[o + 6] * x + R[o + 7] * y + R[o + 8] * z;
    return out;
  }
  centerOfMass(out = [0, 0, 0]) {
    const { rig } = this, p = [0, 0, 0];
    out[0] = out[1] = out[2] = 0;
    for (let i = 0; i < LINKS; i++) {
      this.point(i, rig.com[i * 3], rig.com[i * 3 + 1], rig.com[i * 3 + 2], p);
      for (let j = 0; j < 3; j++) out[j] += (p[j] * rig.mass[i]) / rig.totalMass;
    }
    return out;
  }
}

const N = 7;
const J = new Float64Array(9 * N), E = new Float64Array(9), A = new Float64Array(N * N), M = new Float64Array(N * N);
const B = new Float64Array(N), S = new Float64Array(N), keep = new Float64Array(N);
const tip = [0, 0, 0], ua = [0, 0, 0], ub = [0, 0, 0];

/**
 * Move a limb so that a point on its last link reaches a world position and up to two directions of
 * that link line up with world directions. `ref` pulls the free joints to a natural posture.
 *
 * goal: { link, point, at, w, axisA, dirA, wA, axisB, dirB, wB }
 * With the default w = 12 one centimetre weighs as much as 0.12 rad at wA = 1, and the posture pull
 * costs well under a millimetre.
 * Levenberg-Marquardt with joint limits: a step that makes things worse is taken back and shortened.
 * Returns the remaining distance in metres.
 */
export function reach(pose, first, count, goal, ref, pull = 0.004, rounds = 12) {
  const { rig, q, R, T } = pose;
  const { link, point, at, w = 12, axisA, dirA, wA = 0, axisB, dirB, wB = 0 } = goal;
  const rows = wA ? 6 : 3, total = rows + (wB ? 3 : 0);
  let gap = 0, best = Infinity, damp = 2e-3, fresh = false;
  for (let round = 0; ; round++) {
    pose.forward(first + 1, first + count);
    pose.point(link, point[0], point[1], point[2], tip);
    let cost = 0;
    for (let k = 0; k < 3; k++) E[k] = (at[k] - tip[k]) * w;
    if (wA) {
      pose.dir(link, axisA[0], axisA[1], axisA[2], ua);
      for (let k = 0; k < 3; k++) E[3 + k] = (dirA[k] - ua[k]) * wA;
    }
    if (wB) {
      pose.dir(link, axisB[0], axisB[1], axisB[2], ub);
      for (let k = 0; k < 3; k++) E[rows + k] = (dirB[k] - ub[k]) * wB;
    }
    for (let k = 0; k < total; k++) cost += E[k] * E[k];
    if (ref) for (let i = 0; i < count; i++) cost += pull * (ref[first + i] - q[first + i]) ** 2;
    if (cost < best) {
      const done = best - cost < 1e-7;
      best = cost;
      gap = Math.hypot(at[0] - tip[0], at[1] - tip[1], at[2] - tip[2]);
      for (let i = 0; i < count; i++) keep[i] = q[first + i];
      damp = Math.max(damp * 0.2, 1e-6);
      fresh = true;
      if (done) return gap;
    } else {
      for (let i = 0; i < count; i++) q[first + i] = keep[i];
      damp *= 12;
      fresh = false;
      if (round >= rounds || damp > 1e3) { pose.forward(first + 1, first + count); return gap; }
    }
    if (round >= rounds) return gap;
    if (fresh) {
      for (let j = 0; j < count; j++) {
        const b = first + 1 + j, o = b * 9, a = rig.axis[b], t = b * 3;
        const zx = R[o + a], zy = R[o + 3 + a], zz = R[o + 6 + a];
        const dx = tip[0] - T[t], dy = tip[1] - T[t + 1], dz = tip[2] - T[t + 2];
        J[j] = (zy * dz - zz * dy) * w;
        J[N + j] = (zz * dx - zx * dz) * w;
        J[2 * N + j] = (zx * dy - zy * dx) * w;
        if (wA) {
          J[3 * N + j] = (zy * ua[2] - zz * ua[1]) * wA;
          J[4 * N + j] = (zz * ua[0] - zx * ua[2]) * wA;
          J[5 * N + j] = (zx * ua[1] - zy * ua[0]) * wA;
        }
        if (wB) {
          J[rows * N + j] = (zy * ub[2] - zz * ub[1]) * wB;
          J[(rows + 1) * N + j] = (zz * ub[0] - zx * ub[2]) * wB;
          J[(rows + 2) * N + j] = (zx * ub[1] - zy * ub[0]) * wB;
        }
      }
      for (let i = 0; i < count; i++) {
        for (let j = i; j < count; j++) {
          let s = 0;
          for (let k = 0; k < total; k++) s += J[k * N + i] * J[k * N + j];
          M[i * N + j] = M[j * N + i] = s;
        }
        let s = 0;
        for (let k = 0; k < total; k++) s += J[k * N + i] * E[k];
        M[i * N + i] += pull;
        S[i] = s + (ref ? pull * (ref[first + i] - q[first + i]) : 0);
      }
      // A joint that rests on its limit and wants to go further takes no part in this step: otherwise
      // the others would count on help that never comes.
      for (let i = 0; i < count; i++) {
        const k = first + i;
        if ((q[k] >= rig.hi[k] - 1e-9 && S[i] > 0) || (q[k] <= rig.lo[k] + 1e-9 && S[i] < 0)) {
          for (let j = 0; j < count; j++) M[i * N + j] = M[j * N + i] = 0;
          M[i * N + i] = 1;
          S[i] = 0;
        }
      }
    }
    for (let i = 0; i < count; i++) {
      for (let j = 0; j < count; j++) A[i * N + j] = M[i * N + j];
      A[i * N + i] += damp * (1 + M[i * N + i]);
      B[i] = S[i];
    }
    cholesky(count);
    for (let i = 0; i < count; i++) {
      const k = first + i, step = B[i] > 0.7 ? 0.7 : B[i] < -0.7 ? -0.7 : B[i];
      q[k] = Math.min(rig.hi[k], Math.max(rig.lo[k], q[k] + step));
    }
  }
}

function cholesky(n) {
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = A[i * N + j];
      for (let k = 0; k < j; k++) s -= A[i * N + k] * A[j * N + k];
      A[i * N + j] = i === j ? Math.sqrt(Math.max(s, 1e-12)) : s / A[j * N + j];
    }
  }
  for (let i = 0; i < n; i++) {
    let s = B[i];
    for (let k = 0; k < i; k++) s -= A[i * N + k] * B[k];
    B[i] = s / A[i * N + i];
  }
  for (let i = n - 1; i >= 0; i--) {
    let s = B[i];
    for (let k = i + 1; k < n; k++) s -= A[k * N + i] * B[k];
    B[i] = s / A[i * N + i];
  }
}

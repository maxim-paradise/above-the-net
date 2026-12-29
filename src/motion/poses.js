// Upper-body poses and tracks. Angles are written in degrees for the LEFT arm; `mirror` builds the
// right one. Arm order: shoulder pitch (- raises forward), roll (+ away from the body), yaw (+ turns the
// forearm outward), elbow (0 = right angle, 90 = straight), wrist roll (+ palm down), pitch, yaw.
const D = Math.PI / 180;
export const UPPER = 17; // waist yaw, roll, pitch, then 7 left and 7 right arm joints (q[12..28])
const SIDE = [1, -1, -1, 1, -1, 1, -1]; // sign of each arm joint on the right side

export function upper(waist, left, right = left) {
  const u = new Float64Array(UPPER);
  for (let i = 0; i < 3; i++) u[i] = waist[i] * D;
  for (let i = 0; i < 7; i++) {
    u[3 + i] = (left[i] || 0) * D;
    u[10 + i] = (right[i] || 0) * D * SIDE[i];
  }
  return u;
}
/** Swap sides: used for left-handed players. */
export function flip(u, out = new Float64Array(UPPER)) {
  const w0 = -u[0], w1 = -u[1], w2 = u[2];
  for (let i = 0; i < 7; i++) {
    const l = u[3 + i], r = u[10 + i];
    out[3 + i] = r * SIDE[i];
    out[10 + i] = l * SIDE[i];
  }
  out[0] = w0; out[1] = w1; out[2] = w2;
  return out;
}

/** Keyframed vector with shape-preserving cubic slopes (no overshoot, holds stay holds). */
export class Track {
  /** keys: [[time, vector, speed?], ...]. `speed` scales the slope at that key (whips pass 1.6+). */
  constructor(keys) {
    this.t = keys.map((k) => k[0]);
    this.v = keys.map((k) => k[1]);
    this.n = this.v[0].length;
    this.m = keys.map((k, i) => {
      const out = new Float64Array(this.n);
      if (i === 0 || i === keys.length - 1) return out;
      const h0 = this.t[i] - this.t[i - 1], h1 = this.t[i + 1] - this.t[i];
      for (let j = 0; j < this.n; j++) {
        const a = (this.v[i][j] - this.v[i - 1][j]) / h0, b = (this.v[i + 1][j] - this.v[i][j]) / h1;
        if (a * b <= 0) continue;
        const w0 = 2 * h1 + h0, w1 = h1 + 2 * h0;
        const s = ((w0 + w1) / (w0 / a + w1 / b)) * (k[2] ?? 1);
        const cap = 3 * Math.min(Math.abs(a), Math.abs(b));
        out[j] = Math.sign(s) * Math.min(Math.abs(s), cap);
      }
      return out;
    });
  }
  get start() { return this.t[0]; }
  get end() { return this.t[this.t.length - 1]; }
  at(t, out = new Float64Array(this.n)) {
    const { t: T, v, m, n } = this;
    if (t <= T[0]) { for (let j = 0; j < n; j++) out[j] = v[0][j]; return out; }
    const last = T.length - 1;
    if (t >= T[last]) { for (let j = 0; j < n; j++) out[j] = v[last][j]; return out; }
    let i = 0;
    while (t > T[i + 1]) i++;
    const h = T[i + 1] - T[i], u = (t - T[i]) / h, u2 = u * u, u3 = u2 * u;
    const a = 2 * u3 - 3 * u2 + 1, b = (u3 - 2 * u2 + u) * h, c = -2 * u3 + 3 * u2, d = (u3 - u2) * h;
    for (let j = 0; j < n; j++) out[j] = a * v[i][j] + b * m[i][j] + c * v[i + 1][j] + d * m[i + 1][j];
    return out;
  }
}
/** Scalar track: curve([t, v], [t, v], ...)(time) */
export function curve(...keys) {
  const track = new Track(keys.map(([t, v, s]) => [t, [v], s]));
  const out = [0];
  const f = (t) => track.at(t, out)[0];
  f.start = track.start;
  f.end = track.end;
  return f;
}

// ---------------------------------------------------------------- everyday poses
export const STAND = upper([0, 0, 2], [2, 9, 0, 68, 8, 0, 0]);
export const READY = upper([0, 0, 12], [-34, 14, 6, 44, 26, -8, 0]);
export const GUARD = upper([0, 0, 2], [-52, 16, 10, -34, 64, 0, 10]); // front row, hands up at the net
export const RUN = upper([0, 0, 6], [2, 10, -6, -12, 10, 0, 0]);

// ---------------------------------------------------------------- spike, right hand, t = 0 at the ball
const back = [52, 16, 0, 74, 0, 0, 0];
export const SPIKE = new Track([
  [-1.3, upper([0, 0, 6], [-8, 10, 0, 55, 0, 0, 0])],
  [-0.92, upper([0, 0, 12], [-34, 9, 0, 46, 0, 0, 0])],
  [-0.56, upper([-8, 0, 20], back, [58, 18, 0, 76, 0, 0, 0])],
  [-0.4, upper([-16, 0, 16], [16, 14, 0, 58, 0, 0, 0], [30, 18, 0, 62, 0, 0, 0])],
  [-0.24, upper([-24, 0, -4], [-112, 12, 0, 46, 0, 0, 0], [-88, 34, 10, 2, 30, 0, 0]), 1.4],
  [-0.11, upper([-34, 4, -15], [-160, 16, 0, 70, 0, 0, 0], [-150, 62, 18, -34, 70, 0, 22])],
  [-0.045, upper([-10, 2, -6], [-118, 26, 0, 30, 0, 0, 0], [-172, 40, 4, 14, 84, 0, 30]), 1.5],
  [0, upper([12, 0, 7], [-62, 30, 0, 0, 0, 0, 0], [-154, 27, 0, 80, 86, 0, 2]), 1.6],
  [0.07, upper([24, 0, 20], [-20, 30, 0, 8, 0, 0, 0], [-96, 10, -10, 80, 78, 0, -34]), 1.2],
  [0.18, upper([30, -2, 27], [6, 30, 0, 30, 0, 0, 0], [-34, -4, -22, 62, 50, 0, -26])],
  [0.36, upper([14, 0, 22], [-14, 34, 0, 34, 10, 0, 0], [-22, 22, -6, 40, 26, 0, -6])],
  [0.8, READY],
]);

// Whole-body curves that go with the arms. Yaw is relative to the attack line, + = left.
export const SPIKE_YAW = curve([-0.75, 0], [-0.32, -0.42], [-0.12, -0.42], [0, -0.06], [0.12, 0.16], [0.5, 0]);
export const SPIKE_PITCH = curve([-1.3, 0.1], [-0.56, 0.3], [-0.3, 0.1], [-0.11, -0.2], [0, 0.03], [0.1, 0.24], [0.34, 0.22], [0.8, 0.1]);
export const SPIKE_ROLL = curve([-0.3, 0], [-0.1, 0.06], [0, -0.14], [0.14, -0.05], [0.4, 0]);

// ---------------------------------------------------------------- jump serve: hold, two-hand toss, then the same swing
const HOLD = upper([0, 0, 6], [-34, 4, -14, 34, -10, 0, 4]);
export const SERVE = new Track([
  [-2.4, HOLD],
  [-1.72, upper([0, 0, 16], [-24, 4, -12, 48, -10, 0, 4])],
  [-1.4, upper([0, 0, -9], [-128, 8, -10, 74, -8, 0, 8])],
  [-1.18, upper([0, 0, -6], [-120, 16, 0, 66, 0, 0, 0])],
  [-0.92, upper([0, 0, 10], [-44, 10, 0, 50, 0, 0, 0])],
  ...SPIKE.t.map((t, i) => [t, SPIKE.v[i], [0, 0, 0, 0, 1.4, 1, 1.5, 1.6, 1.2][i] || 1]).filter(([t]) => t > -0.6),
]);

// ---------------------------------------------------------------- overhead set, t = 0 when the ball turns round
export const SET = new Track([
  [-0.62, READY],
  [-0.34, upper([0, 0, -5], [-92, 14, 24, 8, 30, -10, 34])],
  [-0.05, upper([0, 0, -7], [-103, 12, 24, 14, 30, -6, 36])],
  [0.02, upper([0, 0, -6], [-106, 12, 24, 20, 30, -4, 34])],
  [0.13, upper([0, 0, -2], [-147, 27, -2, 81, 49, 3, 21]), 1.3],
  [0.34, upper([0, 0, 0], [-147, 30, -8, 82, 56, 4, 10])],
  [0.62, upper([0, 0, 6], [-62, 20, 2, 34, 38, 0, 0])],
  [0.9, READY],
]);

// ---------------------------------------------------------------- palms up in front of the face
export const FEND = new Track([
  [-0.4, READY],
  [-0.04, upper([0, 0, -2], [-51, 3, -4, -3, 83, 8, 53])],
  [0.03, upper([0, 0, -5], [-46, 3, -4, -8, 83, 8, 53])],
  [0.2, upper([0, 0, -2], [-32, 6, 0, -14, 64, -6, 40])],
  [0.6, READY],
]);

// ---------------------------------------------------------------- forearm pass: where the search for a platform starts
export const PLATFORM = upper([0, 0, 18], [-60, -18, 0, 86, -60, 0, 0]);

// ---------------------------------------------------------------- flat-out dive: fly, touch, slide, get up
const reachOut = [-158, 2, -4, 82, 4, 0, -4];
export const DIVE = new Track([
  [-0.55, READY],
  [-0.3, upper([0, 0, 14], [-70, 4, 0, 50, 6, 0, 0])],
  [-0.08, upper([0, 0, -8], reachOut)],
  [0.05, upper([0, 0, -16], reachOut)],
  [0.18, upper([0, 0, -24], [-150, 24, -6, 60, 40, 0, 0])],
  [0.5, upper([0, 0, -22], [-128, 34, 0, 22, 70, 0, 0])],
  [0.8, upper([0, 0, -4], [-88, 26, 0, 30, 76, -40, 0])],
  [1.02, upper([0, 0, 16], [-62, 16, 0, 54, 60, -30, 0])],
  [1.35, upper([0, 0, 20], [-26, 12, 0, 56, 20, 0, 0])],
  [1.7, READY],
]);
export const DIVE_PITCH = curve([-0.55, 0.2], [-0.3, 0.55], [-0.02, 1.2], [0.14, 1.5], [0.5, 1.5], [0.8, 1.16], [1.02, 0.72], [1.35, 0.3], [1.7, 0.1]);
const D2 = Math.PI / 180, legs = (l, r) => Float64Array.from([l[0], l[1], 0, l[2], l[3], 0, r[0], -r[1], 0, r[2], r[3], 0].map((x) => x * D2));
export const DIVE_LEGS = new Track([
  [-0.3, legs([-20, 5, 30, 20], [10, 5, 60, 20])],
  [-0.05, legs([14, 7, 34, 26], [8, 7, 52, 26])],
  [0.14, legs([10, 8, 26, 28], [4, 8, 44, 28])],
  [0.5, legs([2, 9, 22, 28], [-2, 9, 30, 28])],
  [0.78, legs([-88, 12, 112, -10], [-40, 12, 86, 10])],
  [0.98, legs([-112, 12, 128, -30], [-96, 12, 122, -30])],
]);

// ---------------------------------------------------------------- block, t = 0 when the ball crosses the net
export const BLOCK = new Track([
  [-0.62, GUARD],
  [-0.36, upper([0, 0, 10], [-58, 18, 8, -40, 64, 0, 14])],
  [-0.2, upper([0, 0, 2], [-120, 22, 6, 6, 78, 0, 12]), 1.3],
  [-0.05, upper([0, 0, 5], [-163, 21, 0, 74, 84, 0, -8])],
  [0.09, upper([0, 0, 9], [-157, 21, 0, 80, 84, 0, -22])],
  [0.24, upper([0, 0, 8], [-128, 24, 4, 26, 74, 0, 0])],
  [0.5, upper([0, 0, 12], [-50, 20, 8, 0, 50, 0, 0])],
  [0.75, GUARD],
]);

// ---------------------------------------------------------------- between rallies
const up = [-168, 24, 0, 62, 40, 0, 0], hips = [18, 46, 40, -34, 10, 0, 30];
export const MOODS = {
  cheer: { track: new Track([[0, STAND], [0.24, upper([0, 0, 10], [-60, 18, 0, -20, 0, 0, 0])], [0.46, upper([0, 0, -10], up)], [0.62, upper([0, 0, -4], [-160, 32, 0, 48, 40, 0, 0])],
    [0.8, upper([0, 0, -10], up)], [1.0, upper([0, 0, -2], [-156, 34, 0, 40, 40, 0, 0])], [1.3, upper([0, 0, 4], [-60, 20, 0, 20, 10, 0, 0])], [1.7, STAND]]), hop: 0.46 },
  fist: { track: new Track([[0, STAND], [0.26, upper([-16, 0, 8], [-10, 20, 0, 30, 0, 0, 0], [-96, 30, 0, -30, 0, 0, 0])], [0.42, upper([18, 0, 16], [10, 24, 0, 20, 0, 0, 0], [-34, 14, -8, -46, -40, 0, 0]), 1.4],
    [0.62, upper([12, 0, 10], [8, 22, 0, 24, 0, 0, 0], [-46, 14, -8, -50, -40, 0, 0])], [1.0, upper([12, 0, 10], [8, 22, 0, 24, 0, 0, 0], [-46, 14, -8, -50, -40, 0, 0])], [1.45, STAND]]) },
  clap: { track: new Track([[0, STAND], ...[0, 1, 2, 3, 4].flatMap((k) => [[0.3 + k * 0.3, upper([0, 0, 6], [-52, 16, -10, 6, 0, 0, 0])], [0.43 + k * 0.3, upper([0, 0, 6], [-52, 2, -22, 8, 0, 0, 14])]]), [2.1, STAND]]) },
  down: { track: new Track([[0, STAND], [0.5, upper([0, 0, 24], [-6, 8, 0, 70, 0, 0, 0])], [1.5, upper([0, 0, 27], [-4, 8, 0, 72, 0, 0, 0])], [2.1, STAND]]), pitch: curve([0, 0], [0.5, 0.12], [1.5, 0.14], [2.1, 0]) },
  hips: { track: new Track([[0, STAND], [0.5, upper([4, 0, 2], hips)], [2.4, upper([-4, 0, 3], hips)], [2.9, STAND]]) },
  five: { track: new Track([[0, STAND], [0.26, upper([-12, 0, 0], [0, 12, 0, 60, 0, 0, 0], [-120, 26, 0, 10, 60, 0, 0])], [0.42, upper([10, 0, 4], [0, 12, 0, 60, 0, 0, 0], [-128, 8, 0, 58, 80, 0, 0]), 1.4], [0.6, upper([8, 0, 4], [0, 12, 0, 60, 0, 0, 0], [-100, 12, 0, 40, 60, 0, 0])], [1.0, STAND]]) },
  bow: { track: new Track([[0, STAND], [0.7, upper([0, 0, 24], [-14, 4, 0, 82, 0, 0, 0])], [1.5, upper([0, 0, 24], [-14, 4, 0, 82, 0, 0, 0])], [2.2, STAND]]), pitch: curve([0, 0], [0.7, 0.42], [1.5, 0.42], [2.2, 0]) },
};

// The cameraman: critically damped moves between shots, cuts for replays, a kick when the ball is hit.
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, u) => a + (b - a) * u;
const smooth = (u) => { u = clamp(u, 0, 1); return u * u * (3 - 2 * u); };
const mix = (a, b, u) => a.map((v, i) => lerp(v, b[i], u));

/** Field of view that keeps `half` metres left and right visible at distance d, but at least `min` degrees. */
const wide = (aspect, half, d, min) => clamp((2 * Math.atan(Math.max(Math.tan((min * Math.PI) / 360), half / d / aspect)) * 180) / Math.PI, min, 74);

export const SHOTS = {
  /** From behind the home team, breathing with the ball. */
  court({ ball: b, aspect }) {
    const tall = clamp((1.45 - aspect) / 0.95, 0, 1);
    const eye = [lerp(-9.5, -11.2, tall), b[1] * 0.2, lerp(3.55, 5.4, tall)];
    return { eye, at: [lerp(0.5, -0.1, tall) + b[0] * 0.05, b[1] * 0.26, lerp(0.92, 0.7, tall) + Math.max(0, b[2] - 2.3) * 0.16], fov: wide(aspect, 3.55, 9.6, 38) };
  },
  /** Over the shoulder of the server. */
  serve({ who, aspect }) {
    const { x, y } = who;
    return { eye: [x - 2.35, y * 0.7 + 0.75, 2.2], at: [1.6, y * 0.2 - 0.05, 0.95], fov: wide(aspect, 3.0, 8.2, 42) };
  },
  /** The view from the top: behind the hitter, above the tape. */
  top({ at, aspect }) {
    const s = at[1] > 0.6 ? -1 : 1, tall = clamp((1.3 - aspect) / 0.8, 0, 1);
    return { eye: [at[0] - lerp(2.35, 2.75, tall), at[1] + s * lerp(0.5, 0.16, tall), lerp(2.5, 2.62, tall)], at: [3.0, at[1] * lerp(0.3, 0.55, tall), 0.42], fov: wide(aspect, 2.5, 6.2, 52) };
  },
};

/** Room for words: turn the camera so that the subject sits to the right, or higher up on a phone. */
export function aside({ eye, at, fov }, aspect) {
  const d = at.map((v, i) => v - eye[i]), far = Math.hypot(...d), tan = Math.tan((fov * Math.PI) / 360), h = Math.hypot(d[0], d[1]) || 1;
  const side = clamp((aspect - 0.9) / 0.6, 0, 1) * 0.42 * tan * aspect * far, down = clamp((1 - aspect) / 0.4, 0, 1) * 0.4 * tan * far;
  return { eye, at: [at[0] - (d[1] / h) * side, at[1] + (d[0] / h) * side, at[2] - down], fov };
}

/** Television positions for watching two computer teams. */
export const TV = [
  (v) => SHOTS.court(v),
  ({ ball: b, aspect }) => ({ eye: [-2.1 + b[0] * 0.25, -6.6, 2.7], at: [0.1 + b[0] * 0.4, 0.4, 0.95 + Math.max(0, b[2] - 2.4) * 0.2], fov: wide(aspect, 4.2, 6.9, 44) }),
  ({ ball: b, aspect }) => ({ eye: [-7.4, -4.7, 2.7], at: [0.5 + b[0] * 0.15, 0.2 + b[1] * 0.2, 0.95 + Math.max(0, b[2] - 2.4) * 0.15], fov: wide(aspect, 3.8, 8.6, 40) }),
  ({ ball: b, aspect }) => ({ eye: [6.9, -5.2, 1.5], at: [-0.4 + b[0] * 0.15, 0.3 + b[1] * 0.2, 1.1 + Math.max(0, b[2] - 2.4) * 0.2], fov: wide(aspect, 3.8, 8.6, 42) }),
];

/** Cinematic angles for replays and the title. Each returns eye, target and field of view for this instant. */
export const ANGLES = {
  /** Against the windows: silhouettes in the sun shafts. */
  sun: ({ hit, k }) => ({ eye: [hit[0] - 1.1 + k * 0.5, Math.max(-5.7, hit[1] - 4.3), 1.25], at: [hit[0] + 0.1, hit[1], 1.62], fov: 38 }),
  /** From the floor under the net. */
  low: ({ hit, dir, k }) => ({ eye: [hit[0] + dir * (2.5 - k * 0.35), hit[1] - 1.35, 0.32], at: [hit[0], hit[1], 1.75], fov: 46 }),
  /** Behind the hitter. */
  back: ({ hit, dir, k }) => ({ eye: [hit[0] - dir * (2.3 - k * 0.3), hit[1] + 0.75, 1.75], at: [hit[0] + dir * 1.6, hit[1] * 0.6, 1.35], fov: 48 }),
  /** Travelling with the ball. */
  chase: ({ ball, dir }) => ({ eye: [ball[0] - dir * 1.55, ball[1] + 0.42, Math.max(0.55, ball[2] + 0.38)], at: [ball[0] + dir * 1.2, ball[1], Math.max(0.1, ball[2] - 0.15)], fov: 52 }),
  /** Where it lands. */
  land: ({ land, dir, ball }) => ({ eye: [clamp(land[0] + dir * 2.1, -8, 8), clamp(land[1] - 1.7, -5.4, 5.4), 0.5], at: [lerp(land[0], ball[0], 0.45), lerp(land[1], ball[1], 0.45), 0.7 + ball[2] * 0.25], fov: 50 }),
  over: ({ hit, k }) => ({ eye: [hit[0] - 0.9, hit[1] - 0.4 - k * 0.4, 4.9], at: [hit[0] + 0.45, hit[1], 0.8], fov: 46 }),
};
export const POSTCARDS = [
  (u) => ({ eye: [lerp(-4.9, -4.2, u), lerp(-3.7, -3.1, u), 0.85], at: [1.7, 0.45, 2.05], fov: 50 }),
  (u) => ({ eye: [lerp(-1.8, 1.4, u), -5.6, 1.35], at: [lerp(-0.7, 0.4, u), 0, 1.7], fov: 46 }),
  (u) => ({ eye: [lerp(-7.4, -6.6, u), 2.6, lerp(4.3, 3.6, u)], at: [1.2, -0.5, 0.9], fov: 44 }),
  (u) => ({ eye: [lerp(3.2, 2.6, u), lerp(-2.9, -3.4, u), 0.4], at: [-0.7, 0.35, 1.55], fov: 52 }),
];

export class Cameraman {
  constructor(camera) {
    this.camera = camera;
    this.x = [-9, 0, 3.4, 0.7, 0, 1, 38];
    this.v = new Float64Array(7);
    this.kick = 0;
    this.time = 0;
  }
  aim({ eye, at, fov }, dt, w = 4.5) {
    const goal = [...eye, ...at, fov];
    if (w === Infinity) { this.x = goal; this.v.fill(0); return; }
    const e = Math.exp(-w * dt);
    for (let i = 0; i < 7; i++) {
      const d = this.x[i] - goal[i], c = this.v[i] + w * d;
      this.x[i] = goal[i] + (d + c * dt) * e;
      this.v[i] = (this.v[i] - w * c * dt) * e;
    }
  }
  shake(s) { this.kick = Math.min(1, this.kick + s); }
  apply(dt, calm = false) {
    this.time += dt;
    this.kick *= Math.exp(-dt * 7);
    const { camera: c, x, time: t } = this, k = calm ? 0 : this.kick * this.kick, h = calm ? 0 : 1;
    c.position.set(x[0] + k * 0.05 * Math.sin(t * 61), x[1] + k * 0.05 * Math.sin(t * 53 + 1) + h * 0.012 * Math.sin(t * 0.7), clamp(x[2] + k * 0.05 * Math.sin(t * 71 + 2) + h * 0.01 * Math.sin(t * 0.9 + 1), 0.16, 5.9));
    c.position.x = clamp(c.position.x, -11.6, 11.6);
    c.position.y = clamp(c.position.y, -6.8, 6.8);
    c.lookAt(x[3], x[4], x[5]);
    c.fov = x[6] - k * 1.6;
    c.updateProjectionMatrix();
    c.updateMatrixWorld(true);
  }
}
export { clamp, lerp, mix, smooth, wide };

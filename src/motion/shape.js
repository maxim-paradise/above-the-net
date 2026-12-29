// The outside of a robot as capsules: enough to know when a ball runs into one.
import { R_FOOT, TORSO } from '../rig.js';

const side = (s, hip, knee, foot, upper, fore, hand) => [
  [hip, [0, 0, 0], [-0.04, 0, -0.17], 0.062], [knee, [0, 0, 0], [0, 0, -0.29], 0.048], [foot, [-0.04, 0, -0.01], [0.12, 0, -0.01], 0.03],
  [upper, [0, 0, 0.06], [0.015, 0, -0.08], 0.043], [fore, [0, 0, -0.01], [0.18, 0, -0.01], 0.031], [hand, [0.03, 0, 0], [0.15, -0.01 * s, 0], 0.028]];
/** [link, one end, other end, radius] in the frame of the link. */
export const SHAPE = [[0, [0, 0.05, -0.05], [0, -0.05, -0.05], 0.08], [TORSO, [0.005, 0, 0.1], [0.005, 0, 0.25], 0.11], [TORSO, [0.02, 0, 0.42], [0.02, 0, 0.47], 0.085],
  ...side(1, 3, 4, 6, 18, 19, 22), ...side(-1, 9, 10, R_FOOT, 25, 26, 29)];

const a = [0, 0, 0], b = [0, 0, 0];
/** Where a ball of radius r at p is deepest inside a robot: { link, n (out of the robot), depth }, or null. */
export function bump(body, p, r) {
  if ((p[0] - body.x) ** 2 + (p[1] - body.y) ** 2 > 1.7 || p[2] > body.z + 1.2) return null;
  let best = null, deep = 0;
  for (const [link, u, v, thick] of SHAPE) {
    body.pose.point(link, u[0], u[1], u[2], a); body.pose.point(link, v[0], v[1], v[2], b);
    const x = b[0] - a[0], y = b[1] - a[1], z = b[2] - a[2], k = Math.min(1, Math.max(0, ((p[0] - a[0]) * x + (p[1] - a[1]) * y + (p[2] - a[2]) * z) / (x * x + y * y + z * z)));
    const dx = p[0] - a[0] - x * k, dy = p[1] - a[1] - y * k, dz = p[2] - a[2] - z * k, d = Math.hypot(dx, dy, dz) || 1e-6;
    if (r + thick - d > deep) { deep = r + thick - d; best = { link, n: [dx / d, dy / d, dz / d], depth: deep }; }
  }
  return best;
}

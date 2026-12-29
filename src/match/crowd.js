// Robots are solid. Everybody keeps out of the way of the others, whoever is about to play goes first, and
// nobody stands where a ball that somebody else will play has to pass.
const UP = [[0, 0.275]], WIDE = [[0, 0.335]], ARMS = [[0, 0.275], [0.4, 0.12]], FLAT = [[-0.5, 0.17], [-0.05, 0.22], [0.4, 0.22], [0.8, 0.13]]; // [ahead, radius] on the floor
const AHEAD = 0.28; // seconds: people start to give way before they touch
const STIFF = 170, DAMP = 6, MOST = 11;

const shape = (b, now) => (b.act?.mood ? WIDE : b.act?.name === 'dive' && now > b.act.t - 0.32 && now < b.act.t + 1.05 ? FLAT : b.act?.hands && b.act.name !== 'block' && Math.abs(now - b.act.t) < 0.4 ? ARMS : UP);
/** 0: cannot or must not step aside now, 1: free to. */
const yields = (p, now) => {
  const { body: b, task } = p, { jump, skid } = b;
  if (jump && now > jump.off - 0.36 && now < jump.land + 0.05) return 0;
  if (skid && now > skid.from - 0.4) return 0;
  if (b.act?.name === 'hold') return 0;
  return task && !task.done && now < task.t + 0.1 && task.t - now < 1.6 ? (task.kind === 'block' ? 0.35 : 0) : 1;
};

const free = new Float64Array(8), path = [0, 0, 0];
export function crowd({ players, ball, phase, pending }, now) {
  players.forEach((p, i) => { p.body.push[0] = p.body.push[1] = 0; free[i] = yields(p, now); });
  for (let i = 0; i < 8; i++) for (let j = i + 1; j < (i < 4 ? 4 : 8); j++) {
    const a = players[i].body, b = players[j].body, sum = free[i] + free[j];
    if (!sum || Math.hypot(b.x - a.x, b.y - a.y) > 2.4) continue;
    const ca = Math.cos(a.yaw), sa = Math.sin(a.yaw), cb = Math.cos(b.yaw), sb = Math.sin(b.yaw);
    let most = 0, nx = 0, ny = 0;
    for (const [da, ra] of shape(a, now)) for (const [db, rb] of shape(b, now)) for (let k = 0; k < 2; k++) {
      const u = k * AHEAD, dx = b.x + cb * db + b.vx * u - a.x - ca * da - a.vx * u, dy = b.y + sb * db + b.vy * u - a.y - sa * da - a.vy * u;
      const d = Math.hypot(dx, dy) || 1e-3, over = ra + rb - d;
      if (over > most) { most = over; nx = dx / d; ny = dy / d; }
    }
    if (!most) continue;
    const closing = Math.max(0, (a.vx - b.vx) * nx + (a.vy - b.vy) * ny), f = Math.min(MOST, STIFF * most + DAMP * closing);
    a.push[0] -= (nx * f * free[i]) / sum; a.push[1] -= (ny * f * free[i]) / sum;
    b.push[0] += (nx * f * free[j]) / sum; b.push[1] += (ny * f * free[j]) / sum;
  }
  if (phase !== 'rally' || ball.mode !== 'flight') return;
  const end = pending?.t ?? now + 0.7;
  for (let i = 0; i < 8; i++) {
    const p = players[i], b = p.body;
    if (!free[i] || pending?.player === p) continue;
    for (let u = 0.04; u < 0.6 && now + u < end; u += 0.07) {
      ball.at(now + u, path);
      if (path[2] > 1.5) continue;
      const dx = b.x + b.vx * u - path[0], dy = b.y + b.vy * u - path[1], d = Math.hypot(dx, dy) || 1e-3;
      if (d > 0.36) continue;
      const f = Math.min(MOST, (0.36 - d) * 130);
      b.push[0] += (dx / d) * f; b.push[1] += (dy / d) * f;
      break;
    }
  }
}

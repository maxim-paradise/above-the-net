// What a team wants to do. Pure decisions: where to stand, whom to set, where to hit, how well it goes.
import { HALF, WIDE, R, own } from './court.js';

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
/** Skill of the computer: how clean its touches are, how early it reads the hitter, how well it chooses. */
export const LEVELS = [
  { name: 'Easy', touch: 0.38, spread: 0.2, read: 0, wit: 0.17, block: 0.12 },
  { name: 'Normal', touch: 0.72, spread: 0.15, read: 0.1, wit: 0.7, block: 0.42 },
  { name: 'Hard', touch: 0.95, spread: 0.06, read: 0.2, wit: 1.05, block: 0.55 },
];
/** Slots: 0 back (serves), 1 right front, 2 centre front (sets), 3 left front. Own frame. */
export const FORMATION = {
  receive: [[3.5, 0], [2.8, -1.5], [0.75, -0.35], [2.8, 1.5]],
  serving: [[HALF + 1.5, 0.3], [0.62, -1.5], [0.62, 0], [0.62, 1.5]],
  base: [[3.3, 0], [0.75, -1.5], [0.62, 0], [0.75, 1.5]],
  attack: [[3.3, -0.2], [2.35, -2.0], [0.7, -0.1], [2.35, 2.0]],
};
/** Where hitters meet the ball, by slot. */
export const HIT = { 1: [0.56, -1.72], 3: [0.56, 1.72], 0: [1.45, 0.15], 2: [0.56, 0.4] };

export class Brain {
  constructor(match, team, level) {
    Object.assign(this, { match, team, level, rng: match.rng });
  }
  /** How clean a touch is: 1 perfect, 0 hopeless. */
  quality(hard = 0) {
    const { touch, spread } = this.level;
    return clamp(touch + this.rng.gauss() * spread - hard, 0.05, 1);
  }
  serveTarget() {
    const { rng } = this, spots = [[3.6, 1.9], [3.6, -1.9], [2.1, 1.7], [2.1, -1.7], [3.9, 0.1], [3.1, 0.8], [3.1, -0.8]];
    const [x, y] = rng.pick(spots);
    return own(1 - this.team, clamp(x + rng.gauss() * 0.25, 1.4, HALF - 0.25), clamp(y + rng.gauss() * 0.25, 0.25 - WIDE, WIDE - 0.25));
  }
  /** Which hitter gets the ball. */
  setChoice(options, pass) {
    const { rng, level, match } = this;
    let best = null, top = -1e9;
    for (const slot of options) {
      const [, y] = own(this.team, ...HIT[slot]);
      // Blockers standing close to that spot make it worse, and nobody likes to be predictable.
      let crowd = 0;
      for (const p of match.team(1 - this.team)) if (Math.abs(p.body.x) < 1.3) crowd += clamp(1 - Math.abs(p.body.y - y) / 1.2, 0, 1);
      const score = -crowd * level.wit + (slot === 0 ? -0.25 : 0) + (this.recent === slot ? -0.35 : 0) + rng() * 0.9 - (slot === 0 && pass < 0.6 ? 1 : 0);
      if (score > top) { top = score; best = slot; }
    }
    this.recent = best;
    return best;
  }
  /** Look at the other court and pick the most painful spot: { x, y, style }. */
  attackChoice(from) {
    const { rng, level, match, team } = this, rivals = match.team(1 - team);
    const wall = rivals.filter((p) => p.task?.kind === 'block'), ground = rivals.filter((p) => p.task?.kind !== 'block');
    let best = null, top = -1e9;
    const consider = (x, y, style) => {
      const [tx, ty] = own(1 - team, x, y);
      const run = Math.abs(from[0]) / (Math.abs(from[0]) + x), cross = from[1] + (ty - from[1]) * run;
      let stuffed = 0;
      if (style !== 'tip') for (const p of wall) stuffed = Math.max(stuffed, clamp(1.25 - Math.abs(p.task.y - cross) / 0.36, 0, 1));
      const near = Math.min(3, ...ground.map((p) => Math.hypot(p.body.x - tx, p.body.y - ty)));
      const edge = Math.min(HALF - x, WIDE - Math.abs(y));
      const score = (style === 'tip' ? near * 0.6 - 0.7 : near) - 2.1 * stuffed - (edge < 0.35 ? 0.4 : 0); // a tip hangs in the air, so it has to fall far from everybody
      const s = score * level.wit + rng() * (1.3 - level.wit) * 1.6;
      if (s > top) { top = s; best = { x: tx, y: ty, style }; }
    };
    for (const x of [1.7, 2.4, 3.1, 3.7, 4.1]) for (const y of [-2.2, -1.5, -0.7, 0, 0.7, 1.5, 2.2]) if (x > 2 || Math.abs(y) > 1) consider(x, y, 'hit');
    for (const y of [-1.8, -0.9, 0, 0.9, 1.8]) consider(1.15, y, 'tip');
    return best;
  }
  /** Does the crew let this one go? Only the clear ones, and not always. */
  leaves(x, y) {
    const over = Math.max(Math.abs(x) - HALF, Math.abs(y) - WIDE) - R;
    return over > 0.12 && this.rng() < 0.35 + this.level.wit * 0.6;
  }
}

/** Time a robot needs to get from where it is to a spot, moving as it is now. */
/** Time to turn on the spot until the body faces that way. */
export function turning(body, face) {
  const a = Math.abs(Math.atan2(Math.sin(face - body.yaw), Math.cos(face - body.yaw)));
  return a < 0.3 ? 0 : 0.1 + a / 6.2;
}
export function travel(body, x, y) {
  const dx = x - body.x - body.vx * 0.18, dy = y - body.y - body.vy * 0.18, d = Math.hypot(dx, dy);
  if (d < 0.06) return 0;
  return d < 1.3 ? 1.72 * Math.sqrt(d / 9) : 0.654 + (d - 1.3) / 3.6;
}

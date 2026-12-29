// The court and the pulse. Same dimensions as the training environment of this repository.
export const HALF = 4.5; // net to end line
export const WIDE = 2.6; // centre line of the court to a side line
export const NET = 1.5; // top of the tape
export const NET_DEEP = 0.62; // height of the net itself
export const R = 0.105; // ball radius
export const BEAT = 60 / 128; // every touch lands on this pulse or half of it
export const FACE = [0, Math.PI]; // home looks along +x, away along -x
const SIGN = [-1, 1]; // which half a team owns

/** Own frame (distance from the net, own left) to world and back. The transform is its own inverse. */
export const own = (team, x, y) => [SIGN[team] * x, -SIGN[team] * y];
export const sideOf = (x) => (x < 0 ? 0 : 1);
export const inside = (x, y, slack = R) => Math.abs(x) <= HALF + slack && Math.abs(y) <= WIDE + slack;

/** Small seeded generator: a match can be replayed from its seed. */
export function random(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.gauss = () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
  next.range = (lo, hi) => lo + (hi - lo) * next();
  next.pick = (list) => list[Math.floor(next() * list.length)];
  return next;
}

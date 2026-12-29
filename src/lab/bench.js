// The test bench: the same balls for everybody, as fast as the machine can, without pictures. A trial is defined by its
// settings alone, so the same settings give the same result: ball number i is always thrown at robot i mod 8.
import { SPOT } from './coach.js';
import { Practice } from './practice.js';

const ROBOTS = 8;

export class Bench {
  /** `job`: { kind, net, balls, from, set }. Balls get the numbers `from` to `from + balls - 1`. */
  constructor(rig, L, { kind, net, balls, from = 0, set }) {
    Object.assign(this, { kind, balls, from, score: { balls: 0, on: 0, touched: 0, falls: 0, miss: 0, near: 0 }, busy: 0 });
    this.hall = new Practice(rig, L);
    this.hall.change(set);
    this.hall.seat(Array.from({ length: ROBOTS }, () => ({ x: SPOT[kind], y: 0, yaw: 0, net })));
    this.line = this.hall.pupils.map((_, i) => ({ next: i, open: false }));
    this.hall.hear = (type, p, e) => this.hear(type, p, e);
  }
  hear(type, p, e) {
    const { score, line } = this, mine = line[p.i];
    if (type === 'verdict' && mine.open) this.count(mine, e);
    if (type === 'fall') { score.falls++; if (mine.open) this.count(mine, { good: false, touched: false, miss: -1 }); mine.down = true; }
  }
  count(mine, { good, touched, miss }) {
    const { score } = this;
    mine.open = false; score.balls++; score.on += good ? 1 : 0; score.touched += touched ? 1 : 0;
    if (miss >= 0) { score.near++; score.miss += Math.min(miss, 5); }
  }
  get done() { return this.score.balls >= this.balls; }
  /** Work for about so many milliseconds. */
  pump(ms) {
    const { hall, line } = this, begun = performance.now(), end = begun + ms;
    while (!this.done && performance.now() < end) {
      for (let k = 0; k < 8; k++) hall.step(); // one tick
      for (const p of hall.pupils) {
        const mine = line[p.i];
        if (mine.down) { mine.down = false; p.seen = 0; hall.enrol(p); }
        if (!mine.open && mine.next < this.balls && p.age > 10 && hall.throw(p, this.kind, this.from + mine.next)) { mine.open = true; mine.next += ROBOTS; }
      }
    }
    this.busy += performance.now() - begun;
    return this.done;
  }
  /** Seconds in the gym for every second of work, all robots together. */
  get speed() { return (this.hall.tick * 0.02 * ROBOTS) / (this.busy / 1000 || 1); }
}

// Practice sessions from real rallies: what the coach planned, changed its mind about, and which balls came, while six
// robots played with the network as it is. The next round of training then knows the situations that rallies lead to.
//   node lab/rallies.mjs <file> <nets.bin> [sessions] [first number] [a book to put them after]
import { readFileSync, writeFileSync } from 'node:fs';
import { Rig } from '../src/rig.js';
import { GRAIN, RATE, slip } from '../src/lab/coach.js';
import { engine, NET_BYTES, Practice } from '../src/lab/practice.js';
import { Rally } from '../src/lab/rally.js';
import { random } from '../src/match/court.js';
import { EVENT, EVENTS, FRAMES, TURN } from './coach.mjs';

class Recorder extends Practice {
  constructor(...a) { super(...a); this.done = []; this.notes = []; }
  enrol(p) { this.cut(p); this.notes[p.i] = { frames: [], balls: [], wrong: [] }; super.enrol(p); }
  write(p, k) { super.write(p, k); if (k >= 0) this.notes[p.i].frames[k] = Int16Array.from(this.frame, (v, j) => Math.round(v * GRAIN[j])); }
  send(p, b) { this.notes[p.i].balls.push(slip(b)); super.send(p, b); }
  rewind(p, lead, go) {
    const { frames, wrong } = this.notes[p.i], from = p.age + lead + 1, rows = Array.from({ length: 16 }, (_, i) => frames[Math.min(from + i, frames.length - 1)]);
    wrong.push({ seen: p.age, lead, rows });
    super.rewind(p, lead, go);
  }
  /** Ten seconds each, half a session apart so that nothing is lost at the seams. */
  cut(p) {
    const n = this.notes[p.i];
    if (!n) return;
    for (let from = 0; from + FRAMES <= n.frames.length; from += FRAMES / 2) {
      const t = from / RATE, balls = n.balls.filter((b) => b[2] > t + 0.2 && b[2] < t + FRAMES / RATE - 0.5).slice(0, EVENTS).map((b) => { const c = [...b]; c[1] -= t; c[2] -= t; return c; });
      if (balls.length) this.done.push({ frames: n.frames.slice(from, from + FRAMES), balls, wrong: n.wrong.filter((w) => w.seen > from && w.seen + w.lead + 17 < from + FRAMES).slice(0, EVENTS).map((w) => ({ ...w, seen: w.seen - from })) });
    }
  }
}

const [file, nets, n = 512, first = 1, before] = process.argv.slice(2), read = (name) => readFileSync(new URL(name, import.meta.url)), blob = readFileSync(nets);
const rig = new Rig(JSON.parse(read('../model/g1.json'))), L = await engine(read('live.wasm'), read('plain.wasm'), blob, 8), list = [];
for (let seed = +first; list.length < +n; seed++) {
  const hall = new Recorder(rig, L), rally = new Rally(hall, blob.length / NET_BYTES - 1, seed * 1000);
  rally.vary = random(seed); hall.beat = () => rally.tick();
  for (let k = 0; k < 60 * RATE; k++) hall.advance(1 / RATE);
  hall.pupils.forEach((p) => hall.cut(p));
  list.push(...hall.done);
}
list.length = +n;
const F = new Int16Array(n * FRAMES * 36), E = new Float32Array(n * EVENTS * EVENT).fill(-1), W = new Int16Array(n * EVENTS * TURN).fill(-1);
list.forEach(({ frames, balls, wrong }, i) => {
  frames.forEach((f, k) => F.set(f, (i * FRAMES + k) * 36)); balls.forEach((b, e) => E.set(b, (i * EVENTS + e) * EVENT));
  wrong.forEach(({ seen, lead, rows }, e) => { const at = (i * EVENTS + e) * TURN; W[at] = seen; W[at + 1] = lead; rows.forEach((r, k) => W.set(r, at + 2 + k * 36)); });
});
const old = before ? readFileSync(before) : Buffer.from(Int32Array.of(0, FRAMES, EVENTS, TURN).buffer), [m] = new Int32Array(old.buffer, old.byteOffset, 4), a = 16 + m * FRAMES * 72, b = a + m * EVENTS * EVENT * 4;
writeFileSync(file, Buffer.concat([Buffer.from(Int32Array.of(m + +n, FRAMES, EVENTS, TURN).buffer), old.subarray(16, a), Buffer.from(F.buffer), old.subarray(a, b), Buffer.from(E.buffer), old.subarray(b), Buffer.from(W.buffer)]));

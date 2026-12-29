// Practice sessions of ten seconds for the trainer: balls thrown from anywhere, sets, attacks, serves, walks back.
//   node lab/coach.mjs <file> [sessions] [first seed] [pass|set|spike|serve: nothing else] [1: only balls from team mates]
import { readFileSync, writeFileSync } from 'node:fs';
import { Rig } from '../src/rig.js';
import { Coach, GRAIN, RATE, slip, SPOT } from '../src/lab/coach.js';
import { random } from '../src/match/court.js';

export const SECONDS = 10, FRAMES = RATE * SECONDS, EVENTS = 6, EVENT = 23, TURN = 2 + 16 * 36;

export function session(rig, seed, only, relay) {
  const rng = random(seed), coach = new Coach(rig, seed), events = [], out = new Float32Array(FRAMES * 36), h = 1 / 100;
  let t = -0.8, next = rng.range(0.1, 0.9), balls = 0;
  coach.crouchGoal = coach.crouch = 1; coach.wrong = [];
  // Every other session is like the page: a real court with a real net, one skill, back to the same place after every ball.
  if (seed % 2) {
    only ??= Object.keys(SPOT)[(seed >> 1) % 4];
    const y = rng.range(-2.7, 2.7), yaw = -0.16 * y * rng(), x = SPOT[only];
    coach.strict = true; coach.spot = { x, y, yaw }; coach.place(x, y, yaw);
  }
  coach.relay = relay ?? (seed >> 3) % 2 === 0; // every other session: balls from team mates, seen twice
  for (let k = 0; k < FRAMES;) {
    if (t >= next && balls < EVENTS) {
      const dice = rng(), kind = only ?? (dice < 0.34 ? 'pass' : dice < 0.56 ? 'set' : dice < 0.78 ? 'spike' : dice < 0.92 ? 'serve' : null);
      if (kind) balls++;
      next = (kind ? coach.drill(kind, t, rng, (b) => events.push(b)) : coach.stroll(t, rng)) + rng.range(0, 0.5);
    }
    coach.advance(t, h);
    const n = Math.round(t / h);
    if (n >= 0 && n % (1 / h / RATE) === 0) coach.frame(out, k++ * 36);
    t = (n + 1) * h;
  }
  return { frames: out, wrong: coach.wrong.filter((w) => w.seen >= 0 && w.seen + w.lead + 17 < FRAMES).slice(0, EVENTS), events: events.filter((e) => e.hit < SECONDS - 0.5) };
}

if (process.argv[1]?.endsWith('coach.mjs')) {
  const [file, n = 64, first = 1, only, relay] = process.argv.slice(2), rig = new Rig(JSON.parse(readFileSync(new URL('../model/g1.json', import.meta.url), 'utf8')));
  const F = new Int16Array(n * FRAMES * 36), E = new Float32Array(n * EVENTS * EVENT), W = new Int16Array(n * EVENTS * TURN).fill(-1);
  for (let i = 0; i < n; i++) {
    const { frames, events, wrong } = session(rig, +first + i, only || undefined, relay ? relay === '1' : undefined);
    for (let k = 0; k < frames.length; k++) F[i * frames.length + k] = Math.round(frames[k] * GRAIN[k % 36]);
    wrong.forEach(({ seen, lead, rows }, e) => { const at = (i * EVENTS + e) * TURN; W[at] = seen; W[at + 1] = lead; for (let k = 0; k < rows.length; k++) W[at + 2 + k] = Math.round(rows[k] * GRAIN[k % 36]); });
    for (let e = 0; e < EVENTS; e++) E.set(events[e] ? slip(events[e]) : [-1], (i * EVENTS + e) * EVENT);
  }
  writeFileSync(file, Buffer.concat([Buffer.from(Int32Array.of(n, FRAMES, EVENTS, TURN).buffer), Buffer.from(F.buffer), Buffer.from(E.buffer), Buffer.from(W.buffer)]));
}

// How hard are Easy, Normal and Hard? Three kinds of people and the computer itself play matches to seven points.
//   node tools/levels.mjs [matches per pairing] [threads]     -> a table, and JSON on the last line
import { availableParallelism } from 'node:os';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';

const LEVEL = ['Easy', 'Normal', 'Hard'];
// `off`: how many seconds a press is off (standard deviation), `skip`: how often nobody presses, `wit`: how often it goes where nobody stands.
const PEOPLE = { beginner: { off: 0.13, skip: 0.3, wit: 0 }, ordinary: { off: 0.07, skip: 0.08, wit: 0.5 }, practised: { off: 0.03, skip: 0, wit: 1 } };

if (!isMainThread) {
  const { play } = await import('../tests/play.js'), { random } = await import('../src/match/court.js');
  parentPort.on('message', ({ key, seed, who, levels }) => {
    const h = PEOPLE[who], r = random(seed * 31 + 7), plans = new Map();
    const { m } = play({ seed, target: 7, user: h ? 0 : null, levels, limit: 900, press: h && ((m) => {
      const c = m.cue; if (!c) return;
      let q = plans.get(c);
      if (!q) {
        plans.set(c, (q = { off: r() < h.skip ? null : r.gauss() * h.off, done: false }));
        const back = m.players.slice(4).reduce((s, p) => s + p.body.y, 0) / 4;
        m.aim = c.kind === 'block' ? { x: 0, y: m.ball.p[1] } : r() < h.wit ? { x: 3.6, y: back > 0 ? -1.8 : 1.8 } : { x: r.range(1.5, 4.3), y: r.range(-2.2, 2.2) };
      }
      if (!q.done && q.off !== null && (c.t === null || m.t > c.t + q.off - 0.008)) { q.done = true; m.press(1); }
    }) });
    parentPort.postMessage({ key, won: m.winner === 0, us: m.score[0], them: m.score[1], t: m.t });
  });
} else {
  const n = +(process.argv[2] ?? 40), jobs = [], sums = {};
  for (let seed = 1; seed <= n; seed++) {
    for (const who in PEOPLE) LEVEL.forEach((l, i) => jobs.push({ key: `${who} against ${l}`, seed, who, levels: [1, i] }));
    for (const [a, b] of [[1, 0], [2, 1], [2, 0]]) jobs.push({ key: `computer ${LEVEL[a]} against ${LEVEL[b]}`, seed, levels: [a, b] });
  }
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(+(process.argv[3] ?? availableParallelism()), jobs.length) }, () => new Promise((ok, no) => {
    const w = new Worker(new URL(import.meta.url)), more = () => (next < jobs.length ? w.postMessage(jobs[next++]) : (w.terminate(), ok()));
    w.on('error', no); more();
    w.on('message', ({ key, won, us, them, t }) => { const s = (sums[key] ??= { matches: 0, won: 0, us: 0, them: 0, seconds: 0 }); s.matches++; s.won += won; s.us += us; s.them += them; s.seconds += t; more(); });
  })));
  for (const [key, s] of Object.entries(sums)) console.log(`${key.padEnd(34)} won ${String(Math.round((100 * s.won) / s.matches)).padStart(3)} % of ${s.matches}, ${(s.us / s.matches).toFixed(1)} : ${(s.them / s.matches).toFixed(1)}, ${Math.round(s.seconds / s.matches)} s`);
  console.log(JSON.stringify(sums));
}

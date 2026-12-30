// The final exam: the page's own simulator and test bench, thousands of balls that no network has practised with.
//
//   node lab/grade.mjs exam  <nets.bin> [balls] [threads]     # every stage, every skill      -> JSON on stdout
//   node lab/grade.mjs rally <nets.bin> [minutes] [threads]   # every stage, three against three
//   node lab/grade.mjs sweep <nets.bin> [balls] [threads]     # the last stage, every knob from stop to stop
//
// The page can repeat any of it: the control room runs the same code with the same numbers.
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { Rig } from '../src/rig.js';
import { Bench } from '../src/lab/bench.js';
import { fit, KNOBS, trained } from '../src/lab/knobs.js';
import { engine, NET_BYTES, Practice } from '../src/lab/practice.js';
import { Rally } from '../src/lab/rally.js';

export const FIRST = 200000, SKILLS = ['pass', 'set', 'spike', 'serve'], POINTS = 7, PART = 256;
/** Seven settings from stop to stop, the one of the training, and two next to it: some hills are steep. */
const grid = ({ id, lo, hi, as }) => new Set([...Array.from({ length: POINTS }, (_, i) => lo + ((hi - lo) * i) / (POINTS - 1)), as, as - 0.04 * (hi - lo), as + 0.04 * (hi - lo)].map((v) => fit(id, v)));
const read = (name) => readFileSync(new URL(name, import.meta.url));

if (!isMainThread && workerData?.nets) {
  const rig = new Rig(JSON.parse(read('../model/g1.json'))), nets = readFileSync(workerData.nets), files = [read('live.wasm'), read('plain.wasm')], ready = {};
  parentPort.on('message', async ({ id, job }) => {
    if (job.minutes) {
      const hall = new Practice(rig, (ready[8] ??= await engine(...files, nets, 8))), rally = new Rally(hall, job.net, job.from), runs = [];
      hall.beat = () => rally.tick(); rally.tell = (type, run) => type === 'over' && runs.push(run);
      for (let k = 0; k < job.minutes * 60 * 50; k++) hall.advance(1 / 50);
      return parentPort.postMessage({ id, score: { rallies: runs.length, touches: rally.touches, best: rally.best, runs } });
    }
    const L = (ready[job.set.bits] ??= await engine(...files, nets, job.set.bits)), bench = new Bench(rig, L, job);
    while (!bench.pump(1e4));
    parentPort.postMessage({ id, score: bench.score });
  });
} else if (process.argv[1]?.endsWith('grade.mjs')) {
  const [what = 'exam', nets = new URL('nets.bin', import.meta.url).pathname, balls = 3072, threads = availableParallelism()] = process.argv.slice(2);
  const stages = readFileSync(nets).length / NET_BYTES, jobs = [], add = (key, kind, net, set) => { for (let from = 0; from < +balls; from += PART) jobs.push({ key, job: { kind, net, set, from: FIRST + from, balls: Math.min(PART, balls - from) } }); };
  if (what === 'rally') for (let net = 0; net < stages; net++) for (let part = 0; part < 8; part++) jobs.push({ key: `${net}`, job: { net, minutes: balls / 8, from: FIRST + part * 1000, set: trained() } });
  else if (what === 'exam') for (let net = 0; net < stages; net++) for (const kind of SKILLS) add(`${net} ${kind}`, kind, net, trained());
  else for (const k of KNOBS) for (const v of grid(k)) for (const kind of SKILLS) add(`${kind} ${k.id} ${v}`, kind, stages - 1, { ...trained(), [k.id]: v });
  const sums = {}, begun = performance.now(); let next = 0, done = 0;
  await Promise.all(Array.from({ length: Math.min(+threads, jobs.length) }, () => new Promise((ok, no) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { nets } }), more = () => (next < jobs.length ? w.postMessage({ id: next, job: jobs[next++].job }) : (w.terminate(), ok()));
    w.on('error', no);
    w.on('message', ({ id, score }) => { if (what === 'rally') { const r = (sums[jobs[id].key] ??= { rallies: 0, touches: 0, best: 0, runs: [] }); r.rallies += score.rallies; r.touches += score.touches; r.best = Math.max(r.best, score.best); r.runs.push(...score.runs); }
      const s = what === 'rally' ? {} : (sums[jobs[id].key] ??= { balls: 0, on: 0, touched: 0, falls: 0, miss: 0, near: 0 }); for (const k in s) s[k] += score[k]; process.stderr.isTTY && process.stderr.write(`\r${++done} of ${jobs.length}, ${((performance.now() - begun) / 1000).toFixed(0)} s `); more(); });
    more();
  })));
  process.stderr.isTTY && process.stderr.write('\n');
  const out = {};
  if (what !== 'rally') for (const [key, s] of Object.entries(sums)) { const [a, b, c] = key.split(' '); if (what === 'exam') ((out[a] ??= {})[b] = [s.balls, s.on, s.falls, +(s.miss / (s.near || 1)).toFixed(3), s.touched]); else (((out[a] ??= {})[b] ??= []).push([+c, s.balls, s.on])); }
  if (what === 'rally') { for (const r of Object.values(sums)) { r.runs.sort((a, b) => a - b); r.half = r.runs[r.runs.length >> 1] ?? 0; delete r.runs; } console.log(JSON.stringify(sums)); process.exit(); }
  if (what !== 'exam') for (const a of Object.values(out)) for (const list of Object.values(a)) list.sort((x, y) => x[0] - y[0]);
  console.log(JSON.stringify(out));
}

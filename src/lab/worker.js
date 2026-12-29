// A test bench in a thread of its own.
import { Rig } from '../rig.js';
import { Bench } from './bench.js';
import { engine } from './practice.js';

onmessage = async ({ data: { model, fast, plain, nets, job } }) => {
  try {
    const bench = new Bench(new Rig(model), await engine(fast, plain, nets, job.set.bits), job);
    while (!bench.pump(150)) postMessage({ score: bench.score });
    postMessage({ score: bench.score, speed: bench.speed, done: true });
  } catch (e) { postMessage({ error: String(e?.message ?? e) }); }
};

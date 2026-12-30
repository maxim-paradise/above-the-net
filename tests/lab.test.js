// The lab without a page: its limits, its links, its simulator, its networks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Rig } from '../src/rig.js';
import { between, changed, fit, KNOBS, read, trained, write } from '../src/lab/knobs.js';
import { Bench } from '../src/lab/bench.js';
import { engine, NET_BYTES, Practice } from '../src/lab/practice.js';

const file = (name) => readFileSync(new URL('../lab/' + name, import.meta.url)), rig = new Rig(JSON.parse(readFileSync(new URL('../model/g1.json', import.meta.url), 'utf8')));
const facts = JSON.parse(file('results.json')), nets = file('nets.bin'), last = facts.stages.length - 1;

test('no value gets past its limits', () => {
  for (const k of KNOBS) {
    for (const wild of [1e9, -1e9, Infinity, NaN, '', 'x', null, undefined, {}, '1e999']) { const v = fit(k.id, wild); assert.ok(v >= k.lo && v <= k.hi, `${k.id} ${wild} -> ${v}`); }
    assert.equal(fit(k.id, k.as), k.as); assert.equal(typeof k.say(k.lo), 'string');
  }
});
test('the simulator has the same limits as the page, and keeps them', async () => {
  const L = await engine(file('live.wasm'), file('plain.wasm'), nets);
  KNOBS.filter((k) => !k.page).forEach((k, i) => {
    for (const [which, v] of [k.lo, k.hi, k.as].entries()) assert.ok(Math.abs(L.stop(i, which) - v) < 1e-6, `${k.id}: ${L.stop(i, which)} is not ${v}`);
    assert.ok(Math.abs(L.set(i, 1e9) - k.hi) < 1e-6); assert.ok(Math.abs(L.set(i, -1e9) - k.lo) < 1e-6);
    assert.ok(Math.abs(L.set(i, NaN) - k.lo) < 1e-6, 'not a number changes nothing');
    L.set(i, k.as);
  });
  assert.equal(L.set(99, 1), 0);
});
test('links carry settings, and nothing else', () => {
  const set = { ...trained(), gravity: 8.5, delay: 2, eyes: 0 };
  assert.deepEqual(read(write(set)), set); assert.equal(write(trained()), '');
  assert.deepEqual(changed(read('gravity=1e9&__proto__=5&constructor=1&nonsense=3&delay=abc')).map((k) => k.id), ['gravity']);
});
test("Wilson's interval", () => {
  const [lo, hi] = between(90, 100);
  assert.ok(Math.abs(lo - 0.8256) < 1e-3 && Math.abs(hi - 0.9448) < 1e-3);
  assert.deepEqual(between(0, 0), [0, 1]); assert.equal(between(5, 5)[1], 1);
});
test('every stage in results.json has its network, and it is the one that was examined', () => {
  assert.equal(nets.length, facts.stages.length * NET_BYTES);
  if (facts.sha256) assert.equal(createHash('sha256').update(nets).digest('hex'), facts.sha256);
  for (const s of facts.stages) for (const k of ['pass', 'set', 'spike', 'serve']) { const [balls, on] = s.exam[k]; assert.ok(balls >= 1 && on >= 0 && on <= balls); }
});
test('the same settings give the same result, with SIMD and without falling over', async () => {
  const run = async (set) => { const b = new Bench(rig, await engine(file('live.wasm'), file('plain.wasm'), nets, set.bits), { kind: 'pass', net: last, balls: 16, set }); while (!b.pump(500)); return b.score; };
  const a = await run(trained());
  assert.equal(a.balls, 16); assert.deepEqual(await run(trained()), a);
  for (const wild of ['gravity=99&strength=0&noise=99&load=99&grip=0', 'lesion=1&bits=2&support=0&delay=99&air=99&ball=99']) { const s = await run(read(wild)); assert.equal(s.balls, 16); assert.ok(Number.isFinite(s.miss)); }
});
test('a browser without SIMD gets the same simulator', async () => {
  const where = async (code) => { const h = new Practice(rig, await engine(file(code), file(code), nets)); h.change(trained()); h.seat([{ x: -3.1, y: 0, yaw: 0, net: last }]); for (let i = 0; i < 8 * 25; i++) h.step(); return [...h.pupils[0].now.slice(0, 36)]; };
  const [a, b] = [await where('live.wasm'), await where('plain.wasm')];
  a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 2e-2, `${i}: ${v} and ${b[i]}`));
});

test('three against three: the ball changes hands, and there is only one of it', async () => {
  const { Rally } = await import('../src/lab/rally.js');
  const play = async () => {
    const hall = new Practice(rig, await engine(file('live.wasm'), file('plain.wasm'), nets)), rally = new Rally(hall, last), kinds = [];
    hall.beat = () => rally.tick(); rally.tell = (type, e) => type === 'touch' && kinds.push(e.kind);
    for (let k = 0; k < 40 * 50; k++) {
      hall.advance(1 / 50);
      const seen = hall.pupils.filter((p) => p.balls[0].live && p.now[77] < 0.5 && p !== rally.last && p !== rally.by?.p && p.balls[0].age < 0.5);
      if (rally.state === 'play') assert.ok(seen.length === 0, `${seen.length} balls too many`);
    }
    return { kinds, best: rally.best };
  };
  const a = await play(), b = await play();
  assert.ok(a.best >= 4, `best rally ${a.best}`);
  assert.ok(['serve', 'pass', 'set', 'spike'].every((k) => a.kinds.includes(k)), a.kinds.join(' '));
  assert.deepEqual(a, b, 'the same number gives the same rallies');
});
test('a rally does not depend on how many pictures a second the screen shows, not even after a fall', async () => {
  const { Rally } = await import('../src/lab/rally.js');
  const play = async (rate) => {
    const hall = new Practice(rig, await engine(file('live.wasm'), file('plain.wasm'), nets)), rally = new Rally(hall, last, 222222), seen = [];
    let ticks = 0;
    hall.beat = () => { rally.tick(); if (++ticks === 260) Object.assign(hall.pupils[4], { mode: 'down', wait: 0.4 }); }; // somebody falls and is put back on its feet
    rally.tell = (type, e) => seen.push([ticks, type === 'touch' ? `${e.kind} ${e.side}` : `over ${rally.score}`, ...hall.pupils.map((p) => p.now[0].toFixed(4))].join(' '));
    while (ticks < 700) hall.advance(1 / rate);
    return seen;
  };
  const [a, ...others] = await Promise.all([play(50), play(60), play(144), play(400)]);
  assert.ok(a.length >= 5 && a.some((l) => +l.split(' ')[0] > 330), a.join('\n'));
  for (const b of others) assert.deepEqual(b.slice(0, a.length), a);
});
test('what is left of an old ball does not decide the next rally', async () => {
  const { Rally } = await import('../src/lab/rally.js');
  const hall = new Practice(rig, await engine(file('live.wasm'), file('plain.wasm'), nets)), rally = new Rally(hall, last, 1), runs = [];
  Object.assign(hall.pupils[0].balls[0], { off: true, down: [0, 0] });
  hall.beat = () => rally.tick(); rally.tell = (type, e) => runs.push(type === 'over' ? e : -1);
  for (let i = 0; i < 50 * 5; i++) hall.advance(1 / 50);
  assert.ok(runs.length && runs[0] === -1, `the first thing that happened: ${runs[0]}`);
  assert.equal(hall.pupils[0].spot.x, -2.65); // whoever serves gets up in the field after a fall
});

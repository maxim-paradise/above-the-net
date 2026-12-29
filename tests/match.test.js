import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { L_FOOT, LINKS, R_FOOT, Rig } from '../src/rig.js';
import { Match, WINDOWS } from '../src/match/match.js';
import { BEAT, HALF, R, WIDE } from '../src/match/court.js';

const rig = new Rig(JSON.parse(readFileSync(new URL('../model/g1.json', import.meta.url), 'utf8')));

/** Play one match at 60 Hz and hand every frame and event to the caller. */
function play({ seed = 1, target = 3, levels = [1, 1], user = null, limit = 400, see, on, press }) {
  const m = new Match(rig, { seed, target, levels, user });
  const log = [];
  m.on((type, e) => { log.push({ type, e, t: m.t }); on?.(m, type, e); });
  m.start();
  while (m.phase !== 'over' && m.t < limit) { press?.(m); m.advance(1 / 60); see?.(m); }
  return { m, log };
}

test('matches finish, follow the scoring rules and use every way to win a point', () => {
  const ways = new Set();
  for (const seed of [8, 12]) {
    const { m, log } = play({ seed, target: 7, limit: 900 });
    assert.equal(m.phase, 'over', `seed ${seed} is stuck at ${m.score}`);
    const [a, b] = m.score, points = log.filter((l) => l.type === 'point');
    assert.ok(Math.max(a, b) >= 7 && Math.abs(a - b) >= 2);
    assert.equal(points.length, a + b);
    points.forEach(({ e }) => ways.add(e.how));
    // Whoever wins the point serves next.
    log.forEach((l, i) => { if (l.type === 'ready' && i) assert.equal(l.e.team, log.slice(0, i).filter((k) => k.type === 'point').at(-1)?.e.winner ?? 0); });
  }
  assert.ok(ways.size >= 3, [...ways].join());
});

test('never more than three touches on one side, never twice in a row by the same robot', () => {
  const { log } = play({ seed: 5, target: 5 });
  let side = null, touches = 0, last = null;
  for (const { type, e } of log) {
    if (type === 'ready') { side = null; touches = 0; last = null; }
    if (type !== 'touch') continue;
    if (e.team !== side) { side = e.team; touches = 0; }
    if (e.kind === 'block') { touches = 0; last = null; continue; } // a block does not count
    touches++;
    assert.ok(touches <= 3, `${touches} touches`);
    assert.notEqual(e.player, last);
    last = e.player;
  }
});

test('hits land on the beat of the music', () => {
  const m = new Match(rig, { seed: 2, target: 3, levels: [1, 1], user: null }), off = [];
  m.on((type, e) => { if (type === 'touch' && ['serve', 'set', 'spike'].includes(e.kind)) { const b = (e.t ?? m.t) - m.beat0, s = BEAT / 2; off.push(Math.abs(b / s - Math.round(b / s)) * s); } });
  m.start();
  while (m.phase !== 'over' && m.t < 200) m.advance(1 / 120);
  off.sort((a, b) => a - b);
  assert.ok(off.length > 10);
  assert.ok(off[Math.floor(off.length * 0.9)] < 0.02, `90% within ${off[Math.floor(off.length * 0.9)]} s`);
});

test('nobody sinks into the floor, breaks a joint limit or leaves the hall', () => {
  let low = 1, n = 0;
  play({ seed: 11, target: 3, see: (m) => {
    n++;
    for (const { body } of m.players) {
      const { T, q } = body.pose;
      for (const f of [L_FOOT, R_FOOT]) low = Math.min(low, T[f * 3 + 2]);
      for (let j = 0; j < 29; j++) assert.ok(q[j] >= rig.lo[j] - 1e-6 && q[j] <= rig.hi[j] + 1e-6, `${rig.names[j + 1]} ${q[j]}`);
      for (let i = 0; i < LINKS * 3; i++) assert.ok(Number.isFinite(T[i]));
      assert.ok(Math.abs(body.x) < 11 && Math.abs(body.y) < 6.5);
    }
  } });
  assert.ok(n > 1000);
  assert.ok(low > 0.008, `an ankle got down to ${low}`);
});

test('good timing gets perfect touches and wins, nobody pressing still gives a game', () => {
  const grades = [];
  let wins = 0;
  for (const seed of [4, 5, 6]) {
    const done = new Set();
    const { m } = play({ seed, target: 5, user: 0, levels: [1, 0], on: (m, type, e) => type === 'grade' && grades.push(e.grade), press: (m) => {
      const c = m.cue;
      if (!c || done.has(c)) return;
      m.aim = { x: 3.4, y: m.players[4].body.y > 0 ? -1.6 : 1.6 };
      if (c.t === null || m.t > c.t - 0.018) { done.add(c); m.press(1); }
    } });
    wins += m.winner === 0;
  }
  assert.ok(grades.length > 15, `only ${grades.length} graded touches`);
  assert.ok(grades.filter((g) => g === 'perfect').length / grades.length > 0.9, grades.join());
  assert.ok(wins >= 2, `won ${wins} of 3 against Easy`);
  const idle = play({ seed: 4, target: 3, user: 0, levels: [1, 0] });
  assert.equal(idle.m.phase, 'over');
  assert.ok(WINDOWS);
});

test('the same seed gives the same match', () => {
  const run = () => play({ seed: 21, target: 3 }).m.history.map((h) => `${h.winner}${h.how}${h.rally}`).join();
  assert.equal(run(), run());
});

test('points are called by where the ball lands', () => {
  const { log } = play({ seed: 9, target: 5 });
  let shot = null;
  for (const { type, e } of log) {
    if (type === 'floor') {
      const [x, y] = e.at, inside = Math.abs(x) <= HALF + R && Math.abs(y) <= WIDE + R;
      assert.equal(e.inside, inside);
      shot = { x, inside };
    }
    if (type === 'point' && shot) { if (shot.inside) assert.equal(e.winner, shot.x < 0 ? 1 : 0); shot = null; }
  }
});

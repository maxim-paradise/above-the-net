import { test } from 'node:test';
import assert from 'node:assert/strict';
import { L_FOOT, LINKS, R_FOOT } from '../src/rig.js';
import { Match } from '../src/match/match.js';
import { BEAT, HALF, R, WIDE } from '../src/match/court.js';
import { play, rig } from './play.js';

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

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Ball, Flight, netCrossing, shoot } from '../src/match/ball.js';
import { NET, R } from '../src/match/court.js';

const near = (a, b, e, what) => assert.ok(Math.abs(a - b) < e, `${what}: ${a} vs ${b}`);

test('a shot arrives where and when it was asked to, whatever the drag and the spin', () => {
  for (const [T, w] of [[0.45, [0, 40, 0]], [0.9, [0, 0, 0]], [1.4, [10, -20, 15]], [0.7, [0, 60, 0]]]) {
    const q = [3.1, -1.4, 0.6], f = shoot(2, [-1.2, 0.8, 1.9], q, T, w), p = f.at(2 + T);
    p.forEach((v, i) => near(v, q[i], 1e-3, `axis ${i}, T ${T}`));
  }
});

test('air slows the ball and topspin pulls it down', () => {
  const v = [12, 0, 1], plain = new Flight(0, [0, 0, 2], v), top = new Flight(0, [0, 0, 2], v, [0, 60, 0]);
  assert.ok(plain.at(0.6)[0] < 12 * 0.6, 'drag');
  assert.ok(top.at(0.6)[2] < plain.at(0.6)[2] - 0.2, 'topspin');
});

test('the net crossing is the point on the net plane', () => {
  const f = shoot(0, [-3, 0.5, 1], [3, -1, 1], 1.2), c = netCrossing(f), p = f.at(c.t);
  near(p[0], 0, 1e-3, 'x');
  near(p[1], c.y, 1e-6, 'y');
  assert.ok(c.z > NET + R, 'this lob clears the tape');
});

test('contact is smooth: no jump in place, no teleport between two flights', () => {
  const b = new Ball(), first = new Flight(0, [-2, 0, 1.2], [1, 0, 3]), t = first.falls(1);
  b.launch(first);
  b.launch(shoot(t, first.at(t), [2.4, 0.6, 0.2], 0.9), 0.02);
  let last = b.at(t - 0.1);
  for (let s = t - 0.1; s < t + 0.1; s += 0.001) {
    const p = b.at(s);
    assert.ok(Math.hypot(p[0] - last[0], p[1] - last[1], p[2] - last[2]) < 0.014, `at ${s}`);
    last = p;
  }
});

test('a loose ball bounces lower every time and comes to rest on the floor', () => {
  const b = new Ball(), hits = [];
  b.launch(new Flight(0, [1, 0, 2], [2, 0.5, 0]));
  b.update(0.01, 0.01);
  b.release(0.01);
  for (let i = 0; i < 240 * 12; i++) b.update(0.01 + i / 240, 1 / 240, (type, e) => type === 'bounce' && !e.wall && hits.push(e.speed));
  assert.ok(hits.length > 3);
  hits.forEach((v, i) => i && assert.ok(v < hits[i - 1]));
  near(b.p[2], R, 2e-3, 'height at rest');
});

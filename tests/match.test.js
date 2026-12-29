import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WINDOWS } from '../src/match/match.js';
import { play } from './play.js';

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

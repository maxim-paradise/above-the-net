import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { L_FOREARM, R_FOREARM, Rig } from '../src/rig.js';
import { Match } from '../src/match/match.js';
import { R } from '../src/match/court.js';
import { bump } from '../src/motion/shape.js';

const rig = new Rig(JSON.parse(readFileSync(new URL('../model/g1.json', import.meta.url), 'utf8')));
const FOREARM = 0.031; // radius, m

function watch(seed, seconds, { on, see }) {
  const m = new Match(rig, { seed, target: 25, levels: [2, 2], user: null });
  m.on((type, e) => on?.(m, type, e));
  m.start();
  while (m.t < seconds) { m.advance(1 / 60); see?.(m); }
}
/** Gap between the skin of the ball and one forearm. */
function gap(body, link, p) {
  const a = body.pose.point(link, 0, 0, -0.01), b = body.pose.point(link, 0.2, 0, -0.01), d = b.map((k, i) => k - a[i]);
  const u = Math.min(1, Math.max(0, d.reduce((s, k, i) => s + k * (p[i] - a[i]), 0) / d.reduce((s, k) => s + k * k, 0)));
  return Math.hypot(...a.map((k, i) => p[i] - k - d[i] * u)) - R - FOREARM;
}

test('a pass and a dive take the ball on both forearms at once', () => {
  const gaps = { pass: [], dive: [] };
  for (const seed of [6, 11]) watch(seed, 60, { on: (m, type, { kind, player }) => {
    const name = player?.body.act?.name;
    if (type === 'touch' && (kind === 'pass' || kind === 'dive') && gaps[name]) gaps[name].push(...[L_FOREARM, R_FOREARM].map((link) => Math.abs(gap(player.body, link, m.ball.p))));
  } });
  for (const [name, most] of [['pass', 0.008], ['dive', 0.015]]) {
    assert.ok(gaps[name].length >= 8, `only ${gaps[name].length / 2} of kind ${name}`);
    assert.ok(Math.max(...gaps[name]) < most, `${name}: one arm is ${(Math.max(...gaps[name]) * 1000).toFixed(0)} mm off the ball`);
  }
});

test('the ball bounces off robots and never flies through them', () => {
  const inside = new Map();
  let longest = 0, frames = 0;
  for (const seed of [3, 7]) watch(seed, 60, { see: (m) => {
    if (m.phase !== 'rally' || m.ball.mode !== 'flight') return;
    frames++;
    for (const p of m.players) {
      const plays = (p === m.shot.player && m.t - m.shot.t < 0.4) || p === m.pending?.player;
      const n = !plays && bump(p.body, m.ball.p, R - 0.03) ? (inside.get(p) ?? 0) + 1 : 0;
      inside.set(p, n);
      longest = Math.max(longest, n);
    }
  } });
  assert.ok(frames > 1500);
  assert.ok(longest <= 2, `the ball stayed inside a robot for ${longest} frames`);
});

test('robots of one team keep out of each other', () => {
  let close = 0, frames = 0;
  for (const seed of [4, 9]) watch(seed, 60, { see: (m) => {
    frames++;
    const up = m.players.filter((p) => p.body.act?.name !== 'dive');
    close += up.some((a, i) => up.some((b, k) => k > i && a.team === b.team && Math.hypot(a.body.x - b.body.x, a.body.y - b.body.y) < 0.36));
  } });
  assert.ok(close / frames < 0.02, `${((close / frames) * 100).toFixed(1)} % of the frames`);
});

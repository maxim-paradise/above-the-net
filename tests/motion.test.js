import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { L_FOOT, L_HAND, Rig, R_FOOT, R_HAND } from '../src/rig.js';
import { Match } from '../src/match/match.js';
import { PALM } from '../src/motion/body.js';
import { R } from '../src/match/court.js';

const rig = new Rig(JSON.parse(readFileSync(new URL('../model/g1.json', import.meta.url), 'utf8')));

/** Run a match at 120 Hz, keep the last positions of hands and feet of everybody. */
function watch(seed, seconds, see) {
  const m = new Match(rig, { seed, target: 25, user: null, levels: [2, 2] });
  m.start();
  while (m.t < seconds) { m.advance(1 / 120); see(m); }
  return m;
}

test('hands meet the ball: at every hit a palm is one ball radius away from its centre', () => {
  const gaps = [], hits = [], m = new Match(rig, { seed: 6, target: 25, user: null, levels: [2, 2] });
  const palms = ({ pose }) => [[L_HAND, 1], [R_HAND, -1]].map(([h, s]) => [...pose.point(h, PALM[0], PALM[1] * s, PALM[2], [0, 0, 0])]);
  m.on((type, e) => { if (type === 'touch' && ['serve', 'spike'].includes(e.kind)) hits.push({ at: [...e.at], tip: e.style === 'tip', body: e.player.body, before: palms(e.player.body) }); });
  m.start();
  while (m.t < 60) {
    m.advance(1 / 240);
    for (const { at, tip, body, before } of hits.splice(0)) { // the touch falls between two frames
      const now = palms(body);
      let best = 1;
      for (let u = 0; u <= 1; u += 0.05) for (const h of [0, 1]) best = Math.min(best, Math.abs(Math.hypot(...at.map((v, i) => before[h][i] + (now[h][i] - before[h][i]) * u - v)) - R));
      if (tip) assert.ok(best < 0.04, `a tip is played with the fingers, ${best} m from the palm`);
      else gaps.push(best);
    }
  }
  gaps.sort((a, b) => a - b);
  assert.ok(gaps.length > 8, `${gaps.length} hits`);
  assert.ok(gaps.at(-1) < 0.02, `worst gap ${(gaps.at(-1) * 1000).toFixed(1)} mm`);
});

test('motion is continuous: no limb ever jumps', () => {
  const last = [], links = [L_FOOT, R_FOOT, L_HAND, R_HAND];
  let worst = 0;
  watch(9, 40, (m) => m.players.forEach(({ body }, i) => links.forEach((l, k) => {
    const T = body.pose.T, a = (last[i * 4 + k] ??= [T[l * 3], T[l * 3 + 1], T[l * 3 + 2]]);
    if (m.t > 0.1) worst = Math.max(worst, Math.hypot(T[l * 3] - a[0], T[l * 3 + 1] - a[1], T[l * 3 + 2] - a[2]) * 120);
    for (let c = 0; c < 3; c++) a[c] = T[l * 3 + c];
  })));
  assert.ok(worst < 24, `a hand or foot moved at ${worst.toFixed(1)} m/s`);
});

test('standing feet do not skate', () => {
  const last = [];
  let slip = 0, n = 0;
  watch(4, 30, (m) => m.players.forEach(({ body }, i) => [L_FOOT, R_FOOT].forEach((l, k) => {
    const T = body.pose.T, p = [T[l * 3], T[l * 3 + 1], T[l * 3 + 2]], a = last[i * 2 + k];
    if (a && p[2] < 0.0365 && a[2] < 0.0365) { slip += Math.hypot(p[0] - a[0], p[1] - a[1]) * 120; n++; }
    last[i * 2 + k] = p;
  })));
  assert.ok(n > 5000);
  assert.ok(slip / n < 0.03, `mean slip ${(slip / n * 1000).toFixed(1)} mm/s`);
});

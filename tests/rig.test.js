import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Rig, Pose, reach, LINKS, L_FOOT, R_HAND, V } from '../src/rig.js';

const json = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const rig = new Rig(json('../model/g1.json'));

test('forward kinematics match MuJoCo to a hundredth of a millimetre', () => {
  for (const c of json('./fk_reference.json')) {
    const pose = new Pose(rig);
    pose.root(0.4, -0.2, 0.8, 0, 0, 0);
    pose.q.set(c.q);
    pose.forward();
    for (let i = 0; i < LINKS; i++) {
      for (let k = 0; k < 3; k++) assert.ok(Math.abs(pose.T[i * 3 + k] - c.pos[i][k]) < 1e-5, rig.names[i]);
      for (let k = 0; k < 9; k++) assert.ok(Math.abs(pose.R[i * 9 + k] - c.mat[i][k]) < 1e-5, rig.names[i]);
    }
    pose.centerOfMass().forEach((v, k) => assert.ok(Math.abs(v - c.com[k]) < 1e-5));
  }
});

test('leg IK puts the foot flat where asked and respects joint limits', () => {
  const pose = new Pose(rig);
  const ref = new Float64Array(29);
  ref.set([-0.3, 0, 0, 0.6, -0.3, 0]);
  for (let n = 0; n < 200; n++) {
    const at = [0.08 + 0.13 * Math.sin(n), 0.14 + 0.08 * Math.cos(1.7 * n), 0.035 + 0.012 * (1 + Math.sin(2.3 * n))];
    pose.root(0, 0, 0.66, 0, 0.1 * Math.sin(n * 0.7), 0);
    pose.q.set(ref);
    const goal = { link: L_FOOT, point: [0, 0, 0], at, axisA: [0, 0, 1], dirA: [0, 0, 1], wA: 1,
      axisB: [1, 0, 0], dirB: [1, 0, 0], wB: 1 };
    const gap = reach(pose, V.L_HIP, 6, goal, null, 0, 12);
    assert.ok(gap < 1e-3, `gap ${gap} at ${at}`);
    assert.ok(pose.R[L_FOOT * 9 + 8] > 0.9995, 'sole is level');
    for (let j = 0; j < 6; j++) assert.ok(pose.q[j] >= rig.lo[j] - 1e-9 && pose.q[j] <= rig.hi[j] + 1e-9);
  }
});

test('arm IK reaches any point the arm can reach, with the palm turned the same way', () => {
  const pose = new Pose(rig), want = new Pose(rig), q = new Float64Array(29), ref = new Float64Array(29);
  ref.set([-2.3, -0.4, 0, 0.9, -1.0, 0, 0], V.R_ARM);
  let worst = 0;
  for (let n = 0; n < 200; n++) { // targets come from real joint angles, so a solution exists
    q.set(ref);
    for (let j = 0; j < 7; j++) q[V.R_ARM + j] = Math.min(rig.hi[V.R_ARM + j] - 0.05, Math.max(rig.lo[V.R_ARM + j] + 0.05, ref[V.R_ARM + j] + 0.45 * Math.sin(n * (1.3 + j * 0.71) + j)));
    want.root(0, 0, 0.8, 0, 0, 0); want.q.set(q); want.forward();
    const at = [0, 0, 0], palm = [0, 0, 0];
    want.point(R_HAND, 0.105, 0.024, 0, at); want.dir(R_HAND, 0, 1, 0, palm);
    pose.root(0, 0, 0.8, 0, 0, 0); pose.q.set(ref); pose.forward();
    worst = Math.max(worst, reach(pose, V.R_ARM, 7, { link: R_HAND, point: [0.105, 0.024, 0], at, axisA: [0, 1, 0], dirA: palm, wA: 0.5 }, ref));
    for (let j = 0; j < 7; j++) assert.ok(pose.q[V.R_ARM + j] >= rig.lo[V.R_ARM + j] - 1e-9 && pose.q[V.R_ARM + j] <= rig.hi[V.R_ARM + j] + 1e-9);
  }
  assert.ok(worst < 2.5e-3, `worst gap ${worst}`);
});

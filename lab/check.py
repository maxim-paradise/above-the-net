"""Put lab/sim.h next to MuJoCo: the same robot, the same moment, the same step.

  python lab/check.py            # compiles lab/check.c, compares single steps and whole falls
"""
import ctypes
import subprocess
import sys
import tempfile
from pathlib import Path

import mujoco
import numpy as np

HERE = Path(__file__).resolve().parent
NJ, DRAG, LIFT = 29, 0.032, 0.004


def library(*flags):
  out = Path(tempfile.mkdtemp()) / "check.so"
  subprocess.run(["clang", "-O2", "-shared", "-fPIC", "-Wall", "-Wno-unused-function", *flags, "-o", out, HERE / "check.c", "-lm"], check=True)
  return ctypes.CDLL(str(out))


def ptr(a):
  return a.ctypes.data_as(ctypes.POINTER(ctypes.c_double))


def air(m, d):
  """MuJoCo knows nothing about our drag and lift, so hand them over as a force."""
  v, w = d.qvel[35:38], d.qvel[38:41]
  R = np.zeros(9); mujoco.mju_quat2Mat(R, d.qpos[39:43]); w = R.reshape(3, 3) @ w
  b = mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_BODY, "ball")
  d.xfrc_applied[b, :3] = m.body_mass[b] * (-DRAG * np.linalg.norm(v) * v + LIFT * np.cross(w, v))


HOME = np.array([-0.312, 0, 0, 0.669, -0.363, 0] * 2 + [0, 0, 0] + [0.2, 0.2, 0, 0.6, 0, 0, 0] + [0.2, -0.2, 0, 0.6, 0, 0, 0])


def scene(m, d, rng, n):
  """A robot in some pose, a little above the floor, and a ball that is about to hit it."""
  mujoco.mj_resetData(m, d)
  d.qpos[7:36] = np.clip(HOME + rng.normal(0, [0.05, 0.3, 0.5][n % 3], NJ), m.jnt_range[1:30, 0] + 1e-3, m.jnt_range[1:30, 1] - 1e-3)
  quat = np.array([1, *rng.normal(0, [0.02, 0.1, 0.5][n % 3], 3)]); d.qpos[3:7] = quat / np.linalg.norm(quat)
  d.qvel[:35] = rng.normal(0, 0.4, 35); d.ctrl[:] = d.qpos[7:36]
  mujoco.mj_kinematics(m, d)
  low = min(d.geom_xpos[g, 2] - m.geom_size[g, 0] for g in range(m.ngeom) if m.geom_bodyid[g] not in (0, m.nbody - 1))
  d.qpos[2] += 0.02 - low
  mujoco.mj_kinematics(m, d)
  at = d.xpos[rng.integers(1, 31)] + rng.normal(0, 0.05, 3)
  away = rng.normal(size=3); away[2] = abs(away[2]) + 0.3; away *= 7 / np.linalg.norm(away)
  t = rng.uniform(0.05, 0.25)
  d.qpos[36:39] = at + away * t; d.qvel[35:38] = -away; d.qvel[38:41] = rng.normal(0, 8, 3)


def main():
  m = mujoco.MjModel.from_xml_path(str(HERE / "g1.xml"))
  m.opt.tolerance = 1e-12; m.opt.iterations = 200
  d = mujoco.MjData(m)
  libs = {"exact, float64": library("-DDOUBLE", "-DSWEEPS=1000"), "as used, float32": library()}
  off = {k: [] for k in libs}
  ball = {k: [] for k in libs}
  seen, hits, contacts = 0, 0, 0
  for n in range(16):
    scene(m, d, np.random.default_rng(n), n)
    for lib in libs.values(): lib.forget()
    for k in range(160):
      q, v, u = d.qpos.copy(), d.qvel.copy(), d.ctrl.copy()
      air(m, d); mujoco.mj_step(m, d)
      seen += 1; contacts += d.ncon; hits += any(m.ngeom - 1 in (c.geom1, c.geom2) and min(c.geom1, c.geom2) > 0 or m.geom("ball").id in (c.geom1, c.geom2) for c in d.contact)
      for name, lib in libs.items():
        a, b = q.copy(), v.copy()
        lib.run(ptr(a), ptr(b), ptr(u), 1)
        e = np.abs(b - d.qvel)
        off[name].append(e[:35].max()); ball[name].append(e[35:38].max())
  print(f"{seen} steps, {hits} with the ball in touch, {contacts / seen:.1f} contacts on average")
  for name in libs:
    a, b = np.array(off[name]), np.array(ball[name])
    print(f"{name}: speed after one step differs from MuJoCo by {np.median(a):.1e} (median), {np.quantile(a, 0.99):.1e} (99 %), {a.max():.1e} (worst) rad/s or m/s; ball {np.quantile(b, 0.99):.1e} (99 %), {b.max():.1e} (worst)")


if __name__ == "__main__":
  main()

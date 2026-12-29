# /// script
# requires-python = ">=3.11"
# dependencies = ["mujoco", "numpy"]
# ///
"""Ground truth for tests/rig.test.js: body poses from MuJoCo for a few random joint vectors."""
import json
from pathlib import Path

import mujoco
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
m = mujoco.MjModel.from_xml_path(
  str(ROOT / "third_party/mjlab/src/mjlab/asset_zoo/robots/unitree_g1/xmls/g1.xml"))
d = mujoco.MjData(m)
rng = np.random.default_rng(7)
cases = []
for _ in range(5):
  lo, hi = m.jnt_range[1:].T
  q = rng.uniform(lo * 0.9, hi * 0.9)
  d.qpos[:7] = [0.4, -0.2, 0.8, 1, 0, 0, 0]
  d.qpos[7:] = q
  mujoco.mj_kinematics(m, d)
  mujoco.mj_comPos(m, d)
  cases.append(dict(q=q.round(8).tolist(), pos=d.xpos[1:].round(7).tolist(),
                    mat=d.xmat[1:].round(7).tolist(), com=d.subtree_com[1].round(7).tolist()))
out = ROOT / "tests/fk_reference.json"
out.write_text(json.dumps(cases, separators=(",", ":")))
print(out, out.stat().st_size)

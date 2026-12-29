"""From checkpoints to the page: pack the networks, examine every stage, sweep the knobs, write down what came out.

  python lab/release.py [--balls 3072] [--sweep 384] [--threads 8] <youngest checkpoint> ... <oldest checkpoint>

Nothing in lab/ changes unless the last stage beats the gate below, so a bad network cannot slip onto the page.
"""
import argparse
import hashlib
import json
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from pack import pack, read  # noqa: E402

GATE = {"pass": 0.7, "set": 0.7, "spike": 0.85, "serve": 0.9}


def grade(what, nets, balls, threads):
  return json.loads(subprocess.run(["node", HERE / "grade.mjs", what, nets, str(balls), str(threads)], stdout=subprocess.PIPE, check=True).stdout)


def main():
  a = argparse.ArgumentParser()
  a.add_argument("--balls", type=int, default=3072); a.add_argument("--sweep", type=int, default=384); a.add_argument("--threads", type=int, default=8)
  a.add_argument("checkpoints", nargs="+")
  a = a.parse_args()
  steps, blob = [], b""
  for path in a.checkpoints:
    n, m, k, layers = read(path)
    steps.append(0 if n < 1e6 else n); blob += pack(m, k, layers)
  assert steps == sorted(steps) and len(steps) <= 8, steps
  nets = Path(tempfile.mkdtemp()) / "nets.bin"
  nets.write_bytes(blob)
  exam = grade("exam", nets, a.balls, a.threads)
  last = exam[str(len(steps) - 1)]
  for skill, least in GATE.items():
    share = last[skill][1] / last[skill][0]
    print(f"{skill:6s} {last[skill][1]} of {last[skill][0]} = {100 * share:.1f} %, {last[skill][2]} falls, {last[skill][3]:.2f} m off on average")
    if share < least: sys.exit(f"{skill} is below the gate of {100 * least:.0f} %, nothing written")
  out = {"sha256": hashlib.sha256(blob).hexdigest(), "stages": [{"steps": n, "exam": exam[str(i)]} for i, n in enumerate(steps)]}
  if a.sweep: out["sweep"] = grade("sweep", nets, a.sweep, a.threads)
  (HERE / "nets.bin").write_bytes(blob)
  (HERE / "results.json").write_text(json.dumps(out, separators=(",", ":")) + "\n")


if __name__ == "__main__":
  main()

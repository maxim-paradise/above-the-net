"""From checkpoints to the page: pack the networks, examine every stage, sweep the knobs, write down what came out.

  python lab/release.py [--balls 3072] [--sweep 384] [--minutes 240] [--threads 8] <youngest checkpoint> ... <oldest checkpoint>

Nothing in lab/ changes unless the last stage beats the gate below, so a bad network cannot slip onto the page.
"""
import argparse
import hashlib
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from pack import pack, read  # noqa: E402

GATE = {"pass": 0.7, "set": 0.7, "spike": 0.85, "serve": 0.9}


def measure(what, nets, balls, threads):
  return json.loads(subprocess.run(["node", HERE / "grade.mjs", what, nets, str(balls), str(threads)], stdout=subprocess.PIPE, check=True).stdout)


NAME = {"pass": "Receive", "set": "Set", "spike": "Spike", "serve": "Serve"}


def steps_in_words(n):
  return "none" if n == 0 else f"{n / 1e6:.0f} M" if n < 1e9 else f"{n / 1e9:.2f} B"


def tables(out, second):
  """The numbers for the two READMEs, so that nobody has to type them."""
  stages = out["stages"]
  share = lambda e: f"{100 * e[1] / e[0]:.1f} %"
  short = ["| Practice, steps | " + " | ".join(NAME[k] for k in GATE) + " | Touches in a rally |", "|---|" + "--:|" * 5]
  short += [f"| {steps_in_words(s['steps'])} | " + " | ".join(share(s["exam"][k]) for k in GATE) + f" | {s['rally']['touches'] / max(1, s['rally']['rallies']):.1f} |" for s in stages]
  last, balls = stages[-1], stages[-1]["exam"]["pass"][0]
  note = f"Balls on target, {balls:,} new ones per skill, no noise. Rallies are three against three, until the ball is lost; the longest had {last['rally']['best']} touches."
  long = ["| Skill | On target | Balls touched | Falls | Off target on average |" + (" On target in MuJoCo |" if second else ""), "|---|--:|--:|--:|--:|" + ("--:|" if second else "")]
  for k in GATE:
    n, on, falls, miss, touched = last["exam"][k]
    long.append(f"| {NAME[k]} | {on:,} of {n:,} = {100 * on / n:.1f} % | {touched:,} | {falls} | {miss:.2f} m |" + (f" {second[k][1]:,} of {second[k][0]:,} = {100 * second[k][1] / second[k][0]:.1f} % |" if second else ""))
  return "\n".join(short) + "\n\n" + note, "\n".join(long)


# The knobs of src/lab/knobs.js as a table shows them: name, unit, decimals, factor.
KNOBS = {"gravity": ("Gravity", " m/s²", 2, 1), "air": ("Air on the ball", " ×", 2, 1), "grip": ("Floor grip", "", 2, 1), "ball": ("Ball weight", " g", 0, 1000), "load": ("Backpack", " kg", 1, 1),
         "strength": ("Motor strength", " %", 0, 100), "delay": ("Reaction delay", " ms", 0, 20), "noise": ("Sensor noise", " ×", 1, 1), "share": ("Say of the network", " %", 0, 100),
         "support": ("Coach's torques", " %", 0, 100), "lesion": ("Neurons switched off", " %", 0, 100), "bits": ("Bits per weight", "", 0, 1)}


def limits(out, least=0.8):
  """How far every knob can be turned until fewer than `least` of all balls are on target."""
  rows = ["| Knob | Works from | to |", "|---|--:|--:|"]
  for knob, (name, unit, digits, factor) in KNOBS.items():
    lists = [out["sweep"][skill][knob] for skill in GATE]
    curve = [(p[0][0], sum(q[2] for q in p) / sum(q[1] for q in p)) for p in zip(*lists)]
    top = max(range(len(curve)), key=lambda i: curve[i][1])
    if curve[top][1] < least: continue
    ends = []
    for way in (-1, 1):
      i = top
      while 0 <= i + way < len(curve) and curve[i + way][1] >= least: i += way
      if 0 <= i + way < len(curve):
        (a, p), (b, q) = curve[i], curve[i + way]
        ends.append(f"{factor * (a + (b - a) * (p - least) / (p - q)):.{digits}f}{unit}")
      else: ends.append(f"{factor * curve[i][0]:.{digits}f}{unit} (stop)")
    rows.append(f"| {name} | {ends[0]} | {ends[1]} |")
  blind = " ".join(f"{NAME[k].lower()} {100 * out['sweep'][k]['eyes'][0][2] / out['sweep'][k]['eyes'][0][1]:.0f} %," for k in GATE).rstrip(",")
  return "\n".join(rows) + f"\n\nWithout seeing the ball at all: {blind}. The coach's plan already says where the ball should be."


def write(path, text, mark="numbers"):
  s = path.read_text()
  path.write_text(re.sub(rf"(<!-- {mark} -->\n).*?(<!-- /{mark} -->)", lambda m: m[1] + text + "\n" + m[2], s, flags=re.S))


def main():
  a = argparse.ArgumentParser()
  a.add_argument("--balls", type=int, default=3072); a.add_argument("--sweep", type=int, default=384); a.add_argument("--minutes", type=int, default=240); a.add_argument("--second", help="what second.py printed"); a.add_argument("--threads", type=int, default=8)
  a.add_argument("--measured", type=Path, help="what the workflow exam measured with these networks: a folder with exam/, rally/ and sweep/")
  a.add_argument("checkpoints", nargs="+")
  a = a.parse_args()
  steps, blob = [], b""
  for path in a.checkpoints:
    n, m, k, layers = read(path)
    steps.append(0 if n < 1e6 else n); blob += pack(m, k, layers)
  assert steps == sorted(steps) and len(steps) <= 8, steps
  nets = Path(tempfile.mkdtemp()) / "nets.bin"
  nets.write_bytes(blob)

  def grade(what, *rest):
    if not a.measured: return measure(what, *rest)
    folder = a.measured / what
    if not (folder / "nets.sha256").read_text().startswith(hashlib.sha256(blob).hexdigest()): sys.exit(f"{what} was measured with other networks")
    return json.loads((folder / "result.json").read_text())

  exam = grade("exam", nets, a.balls, a.threads)
  last = exam[str(len(steps) - 1)]
  for skill, least in GATE.items():
    share = last[skill][1] / last[skill][0]
    print(f"{skill:6s} {last[skill][1]} of {last[skill][0]} = {100 * share:.1f} %, {last[skill][2]} falls, {last[skill][3]:.2f} m off on average")
    if share < least: sys.exit(f"{skill} is below the gate of {100 * least:.0f} %, nothing written")
  rally = grade("rally", nets, a.minutes, a.threads)
  for i, r in rally.items(): print(f"stage {i}: {r['touches'] / max(1, r['rallies']):.1f} touches a rally, best {r['best']}, {r['rallies']} rallies")
  out = {"sha256": hashlib.sha256(blob).hexdigest(), "stages": [{"steps": n, "exam": exam[str(i)], "rally": rally[str(i)]} for i, n in enumerate(steps)]}
  if a.sweep: out["sweep"] = grade("sweep", nets, a.sweep, a.threads)
  second = {k: [int(n), int(on)] for k, n, on in re.findall(r"^(\w+) +(\d+) balls .*on target +(\d+)", Path(a.second).read_text(), re.M)} if a.second else None
  if second: out["mujoco"] = second
  (HERE / "nets.bin").write_bytes(blob)
  (HERE / "results.json").write_text(json.dumps(out, separators=(",", ":")) + "\n")
  short, long = tables(out, second)
  if a.sweep: write(HERE / "README.md", limits(out), "limits")
  write(HERE.parent / "README.md", short); write(HERE / "README.md", long + "\n\nAll stages:\n\n" + short)


if __name__ == "__main__":
  main()

# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "scipy", "meshoptimizer", "embreex"]
# ///
"""Build the web version of the Unitree G1 from the openly licensed MJCF and STL files.

  git clone https://github.com/mujocolab/mjlab third_party/mjlab
  uv run --no-project model/build_g1.py            # -> model/raw/g1.{json,bin}
  node tools/pack.mjs                              # -> model/g1.json, g1.bin, g1-near.bin

Input is the BSD-3-Clause G1 description that mjlab ships (see LICENSE next to this file).
Nothing here touches motion capture, so the output can live in git.

For every link: weld the STL, drop triangles nobody can see from outside, simplify to three
levels of detail, transfer normals from the full mesh and bake ambient occlusion per vertex.
Right-hand links are mirrored copies of the left ones, so only the left ones are stored.
"""

from __future__ import annotations

import argparse
import json
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import meshoptimizer as mo
import numpy as np
from embreex import rtcore_scene as rtcs
from embreex.mesh_construction import TriangleMesh
from scipy.spatial import cKDTree

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
XML = ROOT / "third_party/mjlab/src/mjlab/asset_zoo/robots/unitree_g1/xmls/g1.xml"

# Surface kinds the shader understands.
SHELL, DARK, TORSO, HEAD, HAND, FOOT, BAND, VISOR = range(8)
KIND = {"torso_link": TORSO, "head_link": HEAD, "left_rubber_hand": HAND, "left_ankle_roll_link": FOOT,
        "pelvis": DARK, "left_hip_pitch_link": DARK, "logo_link": DARK, "waist_yaw_link": DARK,
        "waist_roll_link": DARK, "left_ankle_pitch_link": DARK, "left_wrist_roll_link": DARK,
        "left_shoulder_pitch_link": DARK}
# Triangles per whole robot. 0: close-ups, 1: play, 2: shadows, reflections and phones.
BUDGET = (76_000, 26_000, 8_000)
# Extra detail where the camera looks: hands and head carry the character.
WEIGHT = {"head_link": 2.4, "left_rubber_hand": 1.7, "torso_link": 1.15, "logo_link": 0.6, "pelvis": 0.55,
          "left_ankle_pitch_link": 0.5, "waist_roll_link": 0.4, "waist_yaw_link": 0.6}


def simplify(v, f, target, prune=False):
  """Quadric simplification that only ever drops vertices, so normals can be looked up later."""
  idx, out = f.astype(np.uint32).ravel(), np.empty(f.size, np.uint32)
  n = mo.simplify(out, idx, v.astype(np.float32), target_index_count=target * 3, target_error=1.0,
                  options=mo.SIMPLIFY_PRUNE if prune else 0)
  used, f = np.unique(out[:n], return_inverse=True)
  return v[used], f.reshape(-1, 3)


def vec(s, default):
  return np.array([float(x) for x in s.split()]) if s else np.array(default, float)


def quat_mat(q):
  w, x, y, z = q / np.linalg.norm(q)
  return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
                   [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
                   [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)]])


def axis_mat(axis, a):
  return quat_mat(np.r_[np.cos(a / 2), np.sin(a / 2) * np.asarray(axis, float)])


def read_model():
  root = ET.parse(XML).getroot()
  files = {m.get("name"): m.get("file") for m in root.iter("mesh")}
  bodies, visuals = [], []

  def walk(el, parent):
    i = len(bodies)
    j = el.find("joint")
    hinge = j is not None
    bodies.append(dict(
      name=el.get("name"), parent=parent,
      pos=(vec(el.get("pos"), [0, 0, 0]) if parent >= 0 else np.zeros(3)).tolist(),
      quat=vec(el.get("quat"), [1, 0, 0, 0]).tolist(),
      joint=j.get("name").removesuffix("_joint") if hinge else None,
      axis=vec(j.get("axis"), [0, 0, 1]).astype(int).tolist() if hinge else None,
      range=vec(j.get("range"), [0, 0]).tolist() if hinge else None,
      mass=float(el.find("inertial").get("mass")),
      com=vec(el.find("inertial").get("pos"), [0, 0, 0]).tolist()))
    for g in el.findall("geom"):
      if g.get("class") == "visual":
        visuals.append(dict(body=i, mesh=g.get("mesh"), file=files[g.get("mesh")],
                            pos=vec(g.get("pos"), [0, 0, 0]), rot=quat_mat(vec(g.get("quat"), [1, 0, 0, 0]))))
    for c in el.findall("body"):
      walk(c, i)

  walk(root.find("worldbody").find("body"), -1)
  assert len(bodies) == 30, len(bodies)
  return bodies, visuals


def load_stl(path):
  b = path.read_bytes()
  n = int(np.frombuffer(b, "<u4", 1, 80)[0])
  rec = np.dtype([("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")])
  tri = np.frombuffer(b, rec, n, 84)["v"].astype(np.float64)
  v, inv = np.unique(tri.reshape(-1, 3).round(5), axis=0, return_inverse=True)
  f = inv.reshape(-1, 3)
  ok = (f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])
  return v, f[ok]


def face_normals(v, f):
  n = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
  area = np.linalg.norm(n, axis=1)
  return n / np.maximum(area, 1e-20)[:, None], area * 0.5


def sphere_dirs(n):
  """Fibonacci sphere, the same well spread directions for every point."""
  i = np.arange(n) + 0.5
  z, t = 1 - 2 * i / n, np.pi * (1 + 5 ** 0.5) * i
  r = np.sqrt(1 - z * z)
  return np.c_[r * np.cos(t), r * np.sin(t), z]


class Caster:
  def __init__(self, v, f):
    self.scene = rtcs.EmbreeScene()
    self.mesh = TriangleMesh(self.scene, v[f].astype(np.float32))

  def openness(self, p, n, rays=96, reach=0.0, eps=2e-4):
    """Cosine-weighted share of the hemisphere above each point that is free. With `reach`
    a hit only counts fully when it is close."""
    d = sphere_dirs(rays * 2)
    out = np.zeros(len(p))
    for s in range(0, len(p), 20_000):
      q, m = p[s:s + 20_000], n[s:s + 20_000]
      cos = m @ d.T
      i, k = np.nonzero(cos > 0.03)
      o = (q[i] + m[i] * eps).astype(np.float32)
      dist = self.scene.run(o, d[k].astype(np.float32), query="DISTANCE")
      free = np.clip(dist / reach, 0, 1) ** 1.5 if reach else (dist > 5).astype(float)
      w = cos[i, k]
      num, den = np.bincount(i, w * free, len(q)), np.bincount(i, w, len(q))
      out[s:s + 20_000] = num / np.maximum(den, 1e-9)
    return out


def drop_hidden(v, f):
  n, _ = face_normals(v, f)
  c = v[f].mean(1)
  seen = Caster(v, f).openness(c, n, rays=48) > 0.004
  # Keep the ring around visible faces, otherwise pinholes open at sharp rims.
  mark = np.zeros(len(v), bool)
  mark[f[seen].ravel()] = True
  keep = seen | (mark[f].sum(1) >= 2)
  return v, f[keep]


def corner_normals(v, f, crease=32):
  """Area-weighted normals per face corner that stop at edges sharper than `crease`."""
  n, area = face_normals(v, f)
  order = np.argsort(f.ravel(), kind="stable")
  faces, verts = order // 3, f.ravel()[order]
  start = np.r_[0, np.flatnonzero(np.diff(verts)) + 1, len(verts)]
  out = np.empty((len(f) * 3, 3))
  c = np.cos(np.radians(crease))
  for a, b in zip(start[:-1], start[1:]):
    m = n[faces[a:b]]
    out[order[a:b]] = ((m @ m.T) > c) @ (m * area[faces[a:b], None])
  return (out / np.maximum(np.linalg.norm(out, axis=1), 1e-20)[:, None]).reshape(-1, 3, 3)


def transfer_normals(v, f, src_p, src_n, tree):
  """Take shading normals from the full mesh, so big panels stay smooth after simplifying."""
  own = corner_normals(v, f, 40)
  fn, _ = face_normals(v, f)
  dist, idx = tree.query(v, k=24, distance_upper_bound=0.006)
  out = own.copy()
  for corner in range(3):
    vi = f[:, corner]
    d, k = dist[vi], np.minimum(idx[vi], len(src_p) - 1)
    m = src_n[k]
    agree = np.einsum("fkj,fj->fk", m, own[:, corner]) > 0.80
    w = np.where(np.isfinite(d) & agree, 1 / (d + 4e-4) ** 2, 0)
    s = np.einsum("fk,fkj->fj", w, m)
    l = np.linalg.norm(s, axis=1)
    good = (l > 1e-9) & (np.einsum("fj,fj->f", s, fn) > 0.25 * l)
    out[good, corner] = s[good] / l[good, None]
  return out


def pack(v, f, cn):
  """Split vertices only where the shading normal really differs."""
  key = np.c_[f.ravel(), (cn.reshape(-1, 3) * 14).round().astype(int)]
  _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
  inv = inv.ravel()
  n = np.zeros((len(first), 3))
  np.add.at(n, inv, cn.reshape(-1, 3))
  l = np.linalg.norm(n, axis=1)
  n = np.where(l[:, None] > 1e-9, n / np.maximum(l, 1e-9)[:, None], [0, 0, 1])
  return v[f.ravel()[first]], n, inv.reshape(-1, 3)


def ring_faces(rows, cols):
  f = []
  for k in range(rows - 1):
    for i in range(cols):
      a, b = k * cols + i, k * cols + (i + 1) % cols
      f += [(a, b, b + cols), (a, b + cols, a + cols)]
  return f


def smooth_loop(x, times):
  for _ in range(times):
    x = (np.roll(x, 1, 0) + 2 * x + np.roll(x, -1, 0)) / 4
  return x


def headband(cast, cols=64):
  """A cloth band just above the brow, laid on the skull with rays shot towards its axis."""
  tilt = axis_mat([0, 1, 0], np.radians(-15))
  c = np.array([0.0, 0, 0.4515])
  a = np.arange(cols) / cols * 2 * np.pi
  out = np.c_[np.cos(a), np.sin(a), np.zeros(cols)]
  rows = []
  for h, grow in ((-0.0112, 0.0004), (-0.0092, 0.0030), (0.0, 0.0036), (0.0092, 0.0030), (0.0112, 0.0004)):
    start = (out * 0.3 + [0, 0, h]) @ tilt.T + c
    hit = cast.scene.run(start.astype(np.float32), (-out @ tilt.T).astype(np.float32), query="DISTANCE")
    r = smooth_loop(0.3 - hit, 4) + grow
    rows.append((out * r[:, None] + [0, 0, h]) @ tilt.T + c)
  pts = np.concatenate(rows)
  return pts, np.array(ring_faces(5, cols)), pts[2 * cols + cols // 2].round(4).tolist()  # last: the knot


def visor(cast, cols=72, rows=14):
  """The simplified MJCF head has no face shield. Close the opening along the front rim."""
  mid = np.array([0.0, 0.398])
  a = np.arange(cols) / cols * 2 * np.pi
  d = np.c_[np.cos(a), np.sin(a)]
  r = np.linspace(0.02, 0.085, 260)
  yz = mid + d[:, None] * r[None, :, None]
  o = np.concatenate([np.full(yz.shape[:2] + (1,), 0.4), yz], -1).reshape(-1, 3)
  hit = cast.scene.run(o.astype(np.float32), np.tile(np.float32([-1, 0, 0]), (len(o), 1)), query="DISTANCE")
  x = (0.4 - hit).reshape(cols, -1)
  x[x < 0.02] = -1  # through the opening, or past the outline
  best = x.argmax(1)
  rim_r, rim_x = smooth_loop(r[best], 3), smooth_loop(x[np.arange(cols), best], 3)
  k = np.linspace(0, 1, rows) ** 0.8
  yz = mid + d[None] * (rim_r[None, :] * k[:, None] * 0.985)[..., None]
  depth = 0.0665 + (rim_x[None] - 0.0665) * (k[:, None] ** 2.2) - 0.0012 * k[:, None] ** 8
  pts = np.concatenate([depth[..., None], yz], -1).reshape(-1, 3)
  print("visor rim x", rim_x.min().round(4), rim_x.max().round(4), "r", rim_r.min().round(4), rim_r.max().round(4))
  f = np.array(ring_faces(rows, cols))
  return pts, f[:, ::-1]


def main():
  ap = argparse.ArgumentParser(description=__doc__)
  ap.add_argument("--xml", type=Path, default=XML)
  ap.add_argument("--out", type=Path, default=HERE / "raw")
  a = ap.parse_args()
  bodies, visuals = read_model()
  index = {b["name"]: i for i, b in enumerate(bodies)}
  parts = [g for g in visuals if not bodies[g["body"]]["name"].startswith("right_")]

  def prepare(g):
    v, f = load_stl(a.xml.parent / "assets" / g["file"])
    v = v @ g["rot"].T + g["pos"]
    full = corner_normals(v, f)
    src = (v[f].reshape(-1, 3), full.reshape(-1, 3))
    if len(f) > 6000:  # ray casting needs no more than this
      v, f = simplify(v, f, max(6000, len(f) // 2))
    v, f = drop_hidden(v, f)
    return dict(g, v=v, f=f, src=src, tree=cKDTree(src[0]), kind=KIND.get(g["mesh"], SHELL))

  with ThreadPoolExecutor(8) as pool:
    parts = list(pool.map(prepare, parts))
  area = np.array([face_normals(p["v"], p["f"])[1].sum() * WEIGHT.get(p["mesh"], 1) for p in parts])
  twice = np.array([2 if bodies[p["body"]]["name"].startswith("left_") else 1 for p in parts])
  need = np.sqrt(area)  # between equal density and equal count, small parts need shape too
  need /= (need * twice).sum()

  # One relaxed pose with the arms away from the body, for ambient occlusion between links.
  pose = {"left_shoulder_roll": .55, "right_shoulder_roll": -.55, "left_elbow": .9, "right_elbow": .9,
          "left_hip_roll": .12, "right_hip_roll": -.12, "left_hip_pitch": -.25, "right_hip_pitch": -.25,
          "left_knee": .5, "right_knee": .5}
  world = []
  for b in bodies:
    r, p = quat_mat(np.array(b["quat"])), np.array(b["pos"])
    if b["joint"]:
      r = r @ axis_mat(b["axis"], pose.get(b["joint"], 0.))
    if b["parent"] >= 0:
      pr, pp = world[b["parent"]]
      r, p = pr @ r, pr @ p + pp
    world.append((r, p))
  vs, fs_, base = [], [], 0
  for p in parts:
    v, f = p["v"], p["f"]
    if len(f) > 5000:
      v, f = simplify(v, f, 5000)
    names = [bodies[p["body"]]["name"]]
    for name, flip in [(names[0], 1), (names[0].replace("left_", "right_"), -1)][:1 + names[0].startswith("left_")]:
      r, t = world[index[name]]
      vs.append((v * [1, flip, 1]) @ r.T + t)
      fs_.append((f if flip > 0 else f[:, ::-1]) + base)
      base += len(v)
  scene = Caster(np.concatenate(vs), np.concatenate(fs_))

  skull = next(g for g in visuals if g["mesh"] == "head_link")
  hv, hf = load_stl(a.xml.parent / "assets" / skull["file"])
  hv = hv @ skull["rot"].T + skull["pos"]
  cast = Caster(hv, hf)
  band_v, band_f, knot = headband(cast)
  visor_v, visor_f = visor(cast)
  blob, lods = bytearray(), []
  scale = 0.56  # metres; the torso link carries the head, so it is the largest
  for level, budget in enumerate(BUDGET):
    def reduce(args):
      p, share = args
      goal = int(np.clip(budget * share, 60, 1e9))
      v, f = p["v"], p["f"]
      if len(f) > goal:
        v, f = simplify(v, f, goal, prune=level > 0)
      cn = transfer_normals(v, f, *p["src"], p["tree"])
      v, n, f = pack(v, f, cn)
      r, t = world[p["body"]]
      ao = scene.openness(v @ r.T + t, n @ r.T, rays=128, reach=0.16, eps=8e-4)
      return v, n, f, p["body"], p["kind"], ao

    with ThreadPoolExecutor(8) as pool:
      done = list(pool.map(reduce, zip(parts, need)))
    torso = index["torso_link"]
    for ev, ef, kind in ((band_v, band_f, BAND), (visor_v, visor_f, VISOR),
                         (visor_v - [0.0025, 0, 0], visor_f[:, ::-1], HEAD)):
      v, n, f = pack(ev, ef, corner_normals(ev, ef, 70))
      done.append((v, n, f, torso, kind, np.ones(len(v))))
    P, N, I, M, base = [], [], [], [], 0
    for v, n, f, body, kind, ao in done:
      assert np.abs(v).max() < scale
      P.append((v / scale * 32767).round().astype("<i2"))
      N.append((n * 127).round().astype("i1"))
      M.append(np.c_[np.full(len(v), body), np.full(len(v), kind), (np.clip(ao, 0, 1) * 255).round()].astype("u1"))
      I.append(f + base)
      base += len(v)
    P, N, M, I = map(np.concatenate, (P, N, M, I))
    entry = dict(verts=len(P), tris=len(I))
    for name, arr in (("pos", P), ("nrm", N), ("meta", M), ("idx", I.astype("<u2" if base < 65536 else "<u4"))):
      while len(blob) % 4:
        blob.append(0)
      entry[name] = len(blob)
      blob += arr.tobytes()
    entry["wide"] = base >= 65536
    lods.append(entry)
    total = sum(len(f) * (1 + bodies[b]["name"].startswith("left_")) for _, _, f, b, _, _ in done)
    print(f"LOD{level}: {total} triangles per robot, {len(P)} stored vertices")
  meta = dict(source="Unitree G1 29-DoF rev 1.0, BSD-3-Clause, via mjlab 447b0ed", scale=scale, knot=knot,
              bodies=bodies, lods=lods)
  a.out.mkdir(exist_ok=True)
  (a.out / "g1.bin").write_bytes(blob)
  (a.out / "g1.json").write_text(json.dumps(meta, separators=(",", ":")))
  print("bytes", len(blob), "- now run: node tools/pack.mjs")


if __name__ == "__main__":
  main()

"""Turn mjlab's Unitree G1 into the model of the lab.

  python lab/model.py path/to/mjlab/src/mjlab/asset_zoo/robots/unitree_g1/xmls/g1.xml

Writes lab/g1.xml, a plain MuJoCo model without meshes (robot, ball, net, floor), and lab/model.h, the same numbers
for the simulator in lab/sim.h. MuJoCo compiles the model, so both describe exactly the same machine.
"""
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

import mujoco
import numpy as np

HERE = Path(__file__).resolve().parent
SIDES = ("left", "right")


def gear(rotor, ratio):
  """Inertia of a two-stage planetary gearbox, seen from the joint."""
  return rotor[0] * (ratio[1] * ratio[2]) ** 2 + rotor[1] * ratio[2] ** 2 + rotor[2]


# Motors: reflected inertia and largest torque (Unitree's data, as in mjlab). Two small motors share ankles and waist.
SMALL = gear((0.139e-4, 0.017e-4, 0.169e-4), (1, 1 + 46 / 18, 1 + 56 / 16))
MIDDLE = gear((0.489e-4, 0.098e-4, 0.533e-4), (1, 4.5, 1 + 48 / 22))
BIG = gear((0.489e-4, 0.109e-4, 0.738e-4), (1, 4.5, 5))
TINY = gear((0.068e-4, 0, 0), (1, 5, 5))
MOTORS = [  # joint, inertia, torque, stiffness, damping
  ("hip_pitch|hip_yaw|waist_yaw", MIDDLE, 88, 120, 4.0),
  ("hip_roll|knee", BIG, 139, 180, 6.0),
  ("ankle", 2 * SMALL, 50, 60, 2.0),
  ("waist_roll|waist_pitch", 2 * SMALL, 50, 150, 4.0),
  ("shoulder|elbow|wrist_roll", SMALL, 25, 60, 2.0),
  ("wrist_pitch|wrist_yaw", TINY, 5, 30, 1.0),
]
# Shapes that touch things: link, name, radius, one end, other end. Most are mjlab's own capsules.
SHAPES = [("pelvis", "pelvis", 0.07, (0, 0, -0.08), (0, 0, -0.08))]
for s, y in zip(SIDES, (1, -1)):
  SHAPES += [
    (f"{s}_hip_roll_link", f"{s}_hip", 0.06, (0.02, 0, 0), (0.02, 0, -0.08)),
    (f"{s}_hip_yaw_link", f"{s}_thigh", 0.055, (0, 0, -0.03), (-0.06, 0, -0.17)),
    (f"{s}_knee_link", f"{s}_shin", 0.045, (0.01, 0, 0), (0.01, 0, -0.24)),
    (f"{s}_ankle_roll_link", f"{s}_foot", 0.028, (-0.03, 0, -0.004), (0.11, 0, -0.004)),
  ]
SHAPES += [("torso_link", "torso", 0.09, (0.01, 0, 0.08), (0.01, 0, 0.2)), ("torso_link", "head", 0.075, (0.01, 0, 0.42), (0.01, 0, 0.42))]
for s, y in zip(SIDES, (1, -1)):
  SHAPES += [
    (f"{s}_shoulder_yaw_link", f"{s}_arm", 0.035, (0, 0, -0.08), (0, 0, 0.05)),
    (f"{s}_elbow_link", f"{s}_elbow", 0.035, (-0.01, 0, -0.01), (0.08, 0, -0.01)),
    (f"{s}_wrist_pitch_link", f"{s}_wrist", 0.035, (-0.01, 0, 0), (0.06, 0, 0)),
    (f"{s}_wrist_yaw_link", f"{s}_hand", 0.035, (0.07, 0, 0), (0.15, -0.02 * y, 0)),
  ]
SOLES = [(x, y) for x, y in ((-0.046, 0.02), (-0.046, -0.02), (0.112, 0.024), (0.112, -0.024))]
SOLE_R, SOLE_Z = 0.01, -0.025
names = [n for _, n, *_ in SHAPES]
arm = lambda s: [f"{s}_elbow", f"{s}_wrist", f"{s}_hand"]
PAIRS = [(f"left_{a}", f"right_{b}") for a, b in (("thigh", "thigh"), ("shin", "shin"), ("foot", "foot"), ("shin", "foot"), ("foot", "shin"))]
PAIRS += [(a, b) for a in arm("left") for b in arm("right")]
PAIRS += [(a, b) for s in SIDES for a in arm(s) for b in ("torso", "left_thigh", "right_thigh", "pelvis")]
PAIRS += [(f"{s}_arm", "torso") for s in SIDES] + [(f"{s}_hand", "head") for s in SIDES]
BALL_R, BALL_M = 0.105, 0.27
# Contacts: time constant and damping of the floor; stiffness and damping (per effective mass) of ball and body.
FLOOR, SELF, BALL, BOUNCE = "0.02 1", "0.01 1", "-60000 -66", "-60000 -46"
STEP = 0.0025


def build(src):
  root = ET.parse(src).getroot()
  root.set("model", "g1_volleyball")
  for tag in ("asset", "tendon", "sensor", "keyframe", "actuator", "contact", "default"):
    for e in root.findall(tag):
      root.remove(e)
  root.find("compiler").attrib.pop("meshdir", None)
  for body in root.iter("body"):
    body.attrib.pop("childclass", None)
    for tag in ("geom", "site", "light", "camera"):
      for e in body.findall(tag):
        body.remove(e)
  bodies = {b.get("name"): b for b in root.iter("body")}
  f = lambda v: " ".join(f"{x:g}" for x in v)
  for link, name, r, a, b in SHAPES:
    if a == b:
      ET.SubElement(bodies[link], "geom", name=name, type="sphere", size=f"{r:g}", pos=f(a), contype="0", conaffinity="0")
    else:
      ET.SubElement(bodies[link], "geom", name=name, type="capsule", size=f"{r:g}", fromto=f((*a, *b)), contype="0", conaffinity="0")
  for s in SIDES:
    for k, (x, y) in enumerate(SOLES):
      ET.SubElement(bodies[f"{s}_ankle_roll_link"], "geom", name=f"{s}_sole{k}", type="sphere", size=f"{SOLE_R:g}", pos=f((x, y, SOLE_Z)), contype="0", conaffinity="0")
  for g in root.iter("geom"):
    g.set("mass", "0")
  world = root.find("worldbody")
  ET.SubElement(world, "geom", name="floor", type="plane", size="0 0 1", contype="0", conaffinity="0")
  ball = ET.SubElement(world, "body", name="ball", pos="3 0 1")
  ET.SubElement(ball, "freejoint", name="ball")
  i = 2 / 3 * BALL_M * BALL_R**2
  ET.SubElement(ball, "inertial", pos="0 0 0", mass=f"{BALL_M:g}", diaginertia=f((i, i, i)))
  ET.SubElement(ball, "geom", name="ball", type="sphere", size=f"{BALL_R:g}", contype="0", conaffinity="0", mass="0")
  # Contacts are listed one by one: who may touch whom, and how.
  c = ET.SubElement(root, "contact")
  for s in SIDES:
    for k in range(len(SOLES)):
      ET.SubElement(c, "pair", geom1="floor", geom2=f"{s}_sole{k}", condim="3", friction="0.8 0.8 0.005 0.0001 0.0001", solref=FLOOR)
  for n in names:
    if not n.endswith("foot"):
      ET.SubElement(c, "pair", geom1="floor", geom2=n, condim="3", friction="0.8 0.8 0.005 0.0001 0.0001", solref=FLOOR)
  for a, b in PAIRS:
    ET.SubElement(c, "pair", geom1=a, geom2=b, condim="1", solref=SELF)
  for n in names:
    ET.SubElement(c, "pair", geom1=n, geom2="ball", condim="3", friction="0.5 0.5 0.005 0.0001 0.0001", solref=BALL)
  ET.SubElement(c, "pair", geom1="floor", geom2="ball", condim="3", friction="0.6 0.6 0.005 0.0001 0.0001", solref=BOUNCE)
  a = ET.SubElement(root, "actuator")
  for j in root.iter("joint"):
    n = j.get("name")
    _, inertia, torque, kp, kd = next(m for m in MOTORS if re.search(m[0], n))
    j.set("armature", f"{inertia:.8g}")
    ET.SubElement(a, "position", name=n.replace("_joint", ""), joint=n, kp=f"{kp:g}", kv=f"{kd:g}", forcerange=f"{-torque} {torque}")
  o = ET.SubElement(root, "option", timestep=f"{STEP:g}", integrator="implicitfast", cone="pyramidal")
  ET.SubElement(o, "flag", eulerdamp="disable")
  ET.indent(root)
  head = "<!-- Unitree G1 for lab/sim.h, made by lab/model.py from mjlab's g1.xml (Apache-2.0; robot data (c) Unitree Robotics, BSD-3-Clause). -->\n"
  (HERE / "g1.xml").write_text(head + ET.tostring(root, encoding="unicode") + "\n")


def export():
  m = mujoco.MjModel.from_xml_path(str(HERE / "g1.xml"))
  d = mujoco.MjData(m)
  mujoco.mj_setConst(m, d)
  nb = 30  # pelvis and 29 links; MuJoCo counts the world as body 0
  mat = lambda q: (lambda r: (mujoco.mju_quat2Mat(r, q), r)[1])(np.zeros(9))
  geom = lambda n: mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_GEOM, n)
  out = ["// Made by lab/model.py. Do not edit.", f"enum {{ NB = {nb}, NJ = {nb - 1}, NV = {nb + 5}, SHAPES = {len(names)}, PAIRS = {len(PAIRS)}, SOLES = {2 * len(SOLES)} }};"]
  num = lambda x: (lambda s: s if any(c in s for c in ".e") else s + ".")(f"{float(x):.9g}") + "f"

  def array(kind, name, v):
    v = np.asarray(v)
    dims = "".join(f"[{k}]" for k in v.shape)
    one = (lambda x: str(int(x))) if kind == "int" else num
    row = lambda a: "{" + ", ".join(row(x) if x.ndim else one(x) for x in a) + "}"
    out.append(f"static const {kind} {name}{dims} = {row(v)};")

  ids = range(1, nb + 1)
  array("int", "PARENT", [m.body_parentid[i] - 1 for i in ids])
  array("float", "POS", [m.body_pos[i] if i > 1 else np.zeros(3) for i in ids])
  array("float", "ROT", [mat(m.body_quat[i]) for i in ids])
  array("int", "AXIS", [0] + [int(np.argmax(m.jnt_axis[i - 1])) for i in ids if i > 1])
  assert all(abs(m.jnt_axis[i].max() - 1) < 1e-9 for i in range(1, nb)), "every joint turns about x, y or z"
  array("float", "MASS", [m.body_mass[i] for i in ids])
  array("float", "COM", [m.body_ipos[i] for i in ids])
  inertia = []
  for i in ids:
    r = mat(m.body_iquat[i]).reshape(3, 3)
    t = r @ np.diag(m.body_inertia[i]) @ r.T
    inertia.append([t[0, 0], t[1, 1], t[2, 2], t[0, 1], t[0, 2], t[1, 2]])
  array("float", "INERTIA", inertia)
  array("float", "ARMATURE", m.dof_armature[6:nb + 5])
  array("float", "KP", m.actuator_gainprm[:, 0])
  array("float", "KD", -m.actuator_biasprm[:, 2])
  array("float", "TORQUE", m.actuator_forcerange[:, 1])
  array("float", "LO", m.jnt_range[1:nb, 0])
  array("float", "HI", m.jnt_range[1:nb, 1])
  array("float", "JOINT_WEIGHT", m.dof_invweight0[6:nb + 5])
  array("float", "BODY_WEIGHT", [m.body_invweight0[i, 0] for i in ids])
  array("int", "SHAPE_LINK", [m.geom_bodyid[geom(n)] - 1 for n in names])
  array("float", "SHAPE_R", [r for _, _, r, _, _ in SHAPES])
  array("float", "SHAPE_A", [a for *_, a, _ in SHAPES])
  array("float", "SHAPE_B", [b for *_, b in SHAPES])
  array("int", "PAIR", [(names.index(a), names.index(b)) for a, b in PAIRS])
  array("int", "SOLE_LINK", [m.geom_bodyid[geom(f"{s}_sole0")] - 1 for s in SIDES for _ in SOLES])
  array("float", "SOLE", [(x, y, SOLE_Z) for _ in SIDES for x, y in SOLES])
  out += [f"static const float SOLE_R = {num(SOLE_R)}, BALL_R = {num(BALL_R)}, BALL_M = {num(BALL_M)}, STEP = {num(STEP)}, HOME_Z = 0.793f;"]
  out += ["enum { " + ", ".join(f"G_{n.upper()} = {i}" for i, n in enumerate(names)) + " };"]
  link = lambda i: mujoco.mj_id2name(m, mujoco.mjtObj.mjOBJ_BODY, i + 1).replace("_link", "").upper()
  out += ["enum { " + ", ".join(f"L_{link(i)} = {i}" for i in range(nb)) + " };"]
  (HERE / "model.h").write_text("\n".join(out) + "\n")
  print(f"robot {m.body_mass[1:nb + 1].sum():.2f} kg, {m.npair} pairs that may touch, model.h {(HERE / 'model.h').stat().st_size} bytes")


build(sys.argv[1])
export()

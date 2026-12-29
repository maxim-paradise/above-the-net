"""Build the school gym and bake its bounced light.

    /Applications/Blender.app/Contents/MacOS/Blender -b -P gym/build_gym.py -- [samples]

Everything is made of a few primitives (panels, boxes, tubes, folded cloth) in the game's own axes:
x along the court, y across it (+y is the sunny side), z up, metres. Light that has bounced at least
once is smooth, so it is baked per vertex with Cycles in four separate sets the game can mix:
low golden sun, setting sun (bounces only, the direct light is computed live), open sky through the
windows, and the ceiling lamps. Output: gym/raw/gym.bin and gym/raw/gym.json, which `node tools/pack.mjs`
turns into the small files that the game loads.
"""
import json
import math
import sys
from pathlib import Path

import bpy
import numpy as np

HERE = Path(__file__).resolve().parent
ARGS = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
SAMPLES = int(ARGS[0]) if ARGS else 1024
X, Y, EAVES, RIDGE = 12.0, 7.2, 6.6, 8.5  # half length, half width, wall height, roof height
BAYS = [-10.0, -6.0, -2.0, 2.0, 6.0, 10.0]  # trusses; a window sits in the middle of each bay
WINDOW = dict(half=1.62, lo=3.62, hi=6.16)
GALLERY = dict(z=3.12, thick=0.14, deep=1.15, rail=4.02)
STAGE = dict(half=4.5, floor=0.95, top=4.7, deep=4.2)
SUNS = {"gold": (29.0, 24.0), "low": (12.5, 34.0)}  # elevation, degrees from +y towards +x

# id, name, albedo (linear), roughness, metalness
MATERIALS = [
    ("floor", (0.50, 0.29, 0.135), 0.3, 0), ("plaster", (0.62, 0.57, 0.49), 0.9, 0),
    ("panel", (0.43, 0.245, 0.12), 0.55, 0), ("trim", (0.21, 0.105, 0.05), 0.45, 0),
    ("stagefloor", (0.24, 0.13, 0.065), 0.4, 0), ("truss", (0.13, 0.20, 0.19), 0.55, 0.0),
    ("roof", (0.44, 0.33, 0.21), 0.85, 0), ("velvet", (0.22, 0.022, 0.026), 0.95, 0),
    ("frame", (0.55, 0.55, 0.52), 0.5, 0), ("drape", (0.60, 0.50, 0.34), 0.95, 0),
    ("door", (0.12, 0.24, 0.22), 0.45, 0), ("rail", (0.62, 0.60, 0.54), 0.4, 0),
    ("housing", (0.26, 0.27, 0.27), 0.35, 1), ("lamp", (0.8, 0.8, 0.8), 0.9, 0),
    ("steel", (0.42, 0.43, 0.45), 0.35, 1), ("pad", (0.02, 0.07, 0.20), 0.6, 0),
    ("mat", (0.03, 0.13, 0.32), 0.7, 0), ("vault", (0.50, 0.31, 0.15), 0.5, 0),
    ("canvas", (0.66, 0.62, 0.55), 0.8, 0), ("board", (0.72, 0.72, 0.70), 0.35, 0),
    ("rim", (0.66, 0.12, 0.02), 0.4, 0), ("rubber", (0.03, 0.03, 0.032), 0.8, 0),
    ("slab", (0.36, 0.34, 0.31), 0.9, 0), ("backdrop", (0.045, 0.028, 0.035), 0.95, 0),
    ("decal", (0.5, 0.4, 0.35), 0.8, 0), ("outside", (0.0, 0.0, 0.0), 1.0, 0),
]
ID = {m[0]: i for i, m in enumerate(MATERIALS)}


class Mesh:
    def __init__(self):
        self.v, self.n, self.uv, self.f, self.m, self.cast = [], [], [], [], [], []
        self.count = 0
        self.casting = False

    def add(self, v, n, f, mat, uv=None):
        v = np.asarray(v, float)
        n = np.broadcast_to(np.asarray(n, float), v.shape)
        self.v.append(v)
        self.n.append(n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9))
        self.uv.append(np.zeros((len(v), 2)) if uv is None else np.asarray(uv, float))
        self.f.append(np.asarray(f, int) + self.count)
        self.m.append(np.full(len(v), ID[mat]))
        self.cast.append(np.full(len(f), self.casting))
        self.count += len(v)

    def sheet(self, origin, u, v, us, vs, mat, holes=(), shape=None, uv=False):
        """Rectangular sheet with cuts at `us`, `vs`; cells inside holes are left out; u x v faces the room."""
        o, u, v = (np.asarray(k, float) for k in (origin, u, v))
        us, vs = np.asarray(us, float), np.asarray(vs, float)
        a, b = np.meshgrid(us, vs, indexing="ij")
        p = o + a[..., None] * u + b[..., None] * v
        n = np.cross(u, v)
        nn = np.broadcast_to(n, p.shape).copy()
        if shape is not None:
            p, nn = shape(a, b, p, nn)
        k = len(vs)
        f = []
        for i in range(len(us) - 1):
            for j in range(k - 1):
                cu, cv = (us[i] + us[i + 1]) / 2, (vs[j] + vs[j + 1]) / 2
                if any(h[0] < cu < h[1] and h[2] < cv < h[3] for h in holes):
                    continue
                q = [i * k + j, (i + 1) * k + j, (i + 1) * k + j + 1, i * k + j + 1]
                f += [[q[0], q[1], q[2]], [q[0], q[2], q[3]]]
        w = np.stack([(a - us[0]) / (us[-1] - us[0]), (b - vs[0]) / (vs[-1] - vs[0])], -1).reshape(-1, 2) if uv else None
        self.add(p.reshape(-1, 3), nn.reshape(-1, 3), f, mat, w)

    def box(self, lo, hi, mat, cell=0.6, skip="", edge=False):
        lo, hi = np.asarray(lo, float), np.asarray(hi, float)
        faces = {"-x": (0, 2, 1, 0), "+x": (0, 1, 2, 1), "-y": (1, 0, 2, 0), "+y": (1, 2, 0, 1), "-z": (2, 1, 0, 0), "+z": (2, 0, 1, 1)}
        for name, (axis, a, b, far) in faces.items():
            if name in skip.split():
                continue
            o = lo.copy()
            o[axis] = (hi if far else lo)[axis]
            u, v = np.zeros(3), np.zeros(3)
            u[a], v[b] = 1, 1
            la, lb = hi[a] - lo[a], hi[b] - lo[b]
            cut = cuts if edge else even
            self.sheet(o, u, v, cut(0, la, cell), cut(0, lb, cell), mat)

    def tube(self, a, b, r, mat, sides=8, cell=1.0, caps=False, r2=None):
        a, b = np.asarray(a, float), np.asarray(b, float)
        d = b - a
        length = np.linalg.norm(d)
        d /= length
        s = np.cross(d, [0, 0, 1] if abs(d[2]) < 0.9 else [1, 0, 0])
        s /= np.linalg.norm(s)
        t = np.cross(d, s)
        ang = np.linspace(0, 2 * np.pi, sides, endpoint=False)
        ring = np.cos(ang)[:, None] * s + np.sin(ang)[:, None] * t
        rows = np.linspace(0, 1, max(2, int(length / cell) + 1))
        rad = lambda k: r + ((r if r2 is None else r2) - r) * k
        v = np.concatenate([a + d * length * k + ring * rad(k) for k in rows])
        f = []
        for i in range(len(rows) - 1):
            for j in range(sides):
                p, q = i * sides + j, i * sides + (j + 1) % sides
                f += [[p, q, q + sides], [p, q + sides, p + sides]]
        self.add(v, np.tile(ring, (len(rows), 1)), f, mat)
        if caps:
            for k, end, sign in ((0, a, -1), (1, b, 1)):
                v = np.concatenate([[end], end + ring * rad(k)])
                f = [[0, 1 + (j + (sign > 0)) % sides, 1 + (j + (sign < 0)) % sides] for j in range(sides)]
                self.add(v, d * sign, [t[::-1] for t in f], mat)

    def ball(self, c, r, mat, n=10):
        a, b = np.meshgrid(np.linspace(0, np.pi, n // 2 + 2), np.linspace(0, 2 * np.pi, n + 1), indexing="ij")
        d = np.stack([np.sin(a) * np.cos(b), np.sin(a) * np.sin(b), np.cos(a)], -1)
        k = n + 1
        f = []
        for i in range(n // 2 + 1):
            for j in range(n):
                p = i * k + j
                f += [[p, p + k, p + k + 1], [p, p + k + 1, p + 1]]
        self.add((np.asarray(c) + d * r).reshape(-1, 3), d.reshape(-1, 3), f, mat)


def even(a, b, cell):
    return np.linspace(a, b, max(2, int(math.ceil((b - a) / cell)) + 1))


def cuts(a, b, cell, marks=()):
    """Cell borders that get finer towards both ends, where corners gather shade; `marks` are kept exactly."""
    inner = sorted({a, b, *[m for m in marks if a < m < b]})
    out = {round(a, 5), round(b, 5)}
    for lo, hi in zip(inner, inner[1:]):
        for k in even(lo, hi, cell):
            out.add(round(k, 5))
    for d in (0.07, 0.2, 0.42):
        for k in (a + d, b - d):
            if a < k < b:
                out.add(round(k, 5))
    res = []
    for k in sorted(out):  # drop slivers, but never the exact marks
        if res and k - res[-1] < 0.03:
            if any(abs(k - m) < 1e-4 for m in inner):
                res[-1] = k
            continue
        res.append(k)
    return res


def folds(amp, waves, phase=0.0, axis=1, sway=0.0):
    """Turn a flat sheet into hanging cloth. `axis` is the world axis the folds go in and out along."""
    def shape(a, b, p, n):
        span = a.max() - a.min()
        w = 2 * np.pi * waves / span
        t = (b - b.min()) / max(b.max() - b.min(), 1e-6)
        k = amp * (0.65 + 0.35 * (1 - t)) * (1 + 0.3 * np.sin(a * w * 0.31 + 1.7))
        d = k * np.sin(a * w + phase + sway * np.sin(3 * t))
        p = p.copy()
        side = np.sign(n[..., axis].flat[0]) or 1
        p[..., axis] += d * side
        slope = k * w * np.cos(a * w + phase + sway * np.sin(3 * t))
        n = n.copy()
        along = int(np.argmax(np.abs(p[-1, 0] - p[0, 0])))
        n[..., along] = -slope * side * side * np.sign(p[-1, 0][along] - p[0, 0][along])
        n[..., axis] = side
        n[..., along] *= side * side
        return p, n
    return shape


def wall_y(g, s):
    """One long wall: wood panels, gallery, tall windows. s = +1 sunny side, -1 shady side."""
    y = s * Y
    u = (1, 0, 0) if s > 0 else (-1, 0, 0)
    inward = lambda x: x if s > 0 else -x  # sheet coordinate of a world x
    face = dict(origin=(0, y, 0), u=(-1, 0, 0) if s < 0 else (1, 0, 0), v=(0, 0, 1))
    # u x v must point into the room: (+x) x z = -y, so the sunny wall uses +x and the shady wall -x.
    mids = [-8, -4, 0, 4, 8]
    windows = [(inward(m) - WINDOW["half"], inward(m) + WINDOW["half"], WINDOW["lo"], WINDOW["hi"]) for m in mids]
    doors = [(inward(d) - 1.0, inward(d) + 1.0, -0.1, 2.25) for d in (9.6,) + ((-6.0,) if s < 0 else (-9.6,))]
    xs = cuts(-X, X, 0.62, [w for h in windows + doors for w in h[:2]])
    g.sheet(**face, us=xs, vs=cuts(0, 2.55, 0.55, [2.25]), mat="panel", holes=doors)
    g.sheet(**face, us=xs, vs=cuts(2.55, EAVES, 0.6, [WINDOW["lo"], WINDOW["hi"]]), mat="plaster", holes=windows)
    g.box((-X, min(y, y - s * 0.07), 2.5), (X, max(y, y - s * 0.07), 2.6), "trim", 0.8, skip="+y" if s > 0 else "-y")
    g.box((-X, min(y, y - s * 0.03), 0), (X, max(y, y - s * 0.03), 0.12), "trim", 0.8, skip="+y" if s > 0 else "-y")
    out = y + s * 0.28  # windows sit in deep reveals
    for a, b, lo, hi in windows:
        a, b = sorted((a if s > 0 else -a, b if s > 0 else -b))
        ry = (min(y, out), max(y, out))
        g.sheet((a, y, lo), (0, s, 0), (0, 0, 1), even(0, 0.28, 0.3), cuts(0, hi - lo, 0.5), "plaster") if s < 0 else g.sheet((a, out, lo), (0, -1, 0), (0, 0, 1), even(0, 0.28, 0.3), cuts(0, hi - lo, 0.5), "plaster")
        g.sheet((b, out, lo), (0, -s, 0), (0, 0, 1), even(0, 0.28, 0.3), cuts(0, hi - lo, 0.5), "plaster") if s < 0 else g.sheet((b, y, lo), (0, 1, 0), (0, 0, 1), even(0, 0.28, 0.3), cuts(0, hi - lo, 0.5), "plaster")
        g.sheet((a, ry[0], lo), (1, 0, 0), (0, 1, 0), even(0, b - a, 0.5), even(0, 0.28, 0.3), "trim")
        g.sheet((a, ry[1], hi), (1, 0, 0), (0, -1, 0), even(0, b - a, 0.5), even(0, 0.28, 0.3), "plaster")
        # Frame: 4 tall panes with a transom.
        fy = (out - 0.05, out) if s > 0 else (out, out + 0.05)
        w = b - a
        for k in range(5):
            x = a + w * k / 4
            r = 0.035 if k in (0, 4) else 0.026
            g.box((x - r, fy[0], lo), (x + r, fy[1], hi), "frame", 1.3)
        for z in (lo + 0.02, lo + (hi - lo) * 0.66, hi - 0.02):
            g.box((a, fy[0], z - 0.03), (b, fy[1], z + 0.03), "frame", 0.9)
        # Curtains gathered on both sides of each window.
        for x0, ph in ((a - 0.30, 0.0), (b - 0.02, 1.4)):
            cy = y - s * 0.12
            o, uu = ((x0, cy, lo - 0.22), (1, 0, 0)) if s > 0 else ((x0 + 0.32, cy, lo - 0.22), (-1, 0, 0))
            g.sheet(o, uu, (0, 0, 1), np.linspace(0, 0.32, 26), even(0, hi - lo + 0.42, 0.5), "drape", shape=folds(0.045, 4.5, ph))
        g.tube((a - 0.42, y - s * 0.12, hi + 0.22), (b + 0.42, y - s * 0.12, hi + 0.22), 0.016, "steel", 6, 1.2)
    # Gallery: slab, edge, railing.
    gy = y - s * GALLERY["deep"]
    lo, hi = min(y, gy), max(y, gy)
    top = GALLERY["z"] + GALLERY["thick"]
    g.box((-X, lo, GALLERY["z"]), (X, hi, top), "slab", 0.45, skip="+y" if s > 0 else "-y")
    ey = gy - s * 0.02
    g.box((-X, min(gy, ey), GALLERY["z"] - 0.1), (X, max(gy, ey), top + 0.06), "trim", 0.7)
    for x in np.arange(-X + 0.1, X, 0.98):
        g.box((x - 0.018, gy - 0.018 + s * 0.03, top), (x + 0.018, gy + 0.018 + s * 0.03, GALLERY["rail"]), "rail", 0.8)
    for z, r in ((GALLERY["rail"], 0.028), (3.78, 0.013), (3.55, 0.013)):
        g.tube((-X, gy + s * 0.03, z), (X, gy + s * 0.03, z), r, "rail", 6, 0.8)
    for x in BAYS:  # brackets
        g.box((x - 0.06, min(y, gy), GALLERY["z"] - 0.24), (x + 0.06, max(y, gy), GALLERY["z"]), "truss", 0.6)
    # Sliding steel doors, set back.
    for a, b, _, hi in doors:
        a, b = sorted((a if s > 0 else -a, b if s > 0 else -b))
        dy = y + s * 0.1
        o, uu = ((a, dy, 0), (1, 0, 0)) if s > 0 else ((b, dy, 0), (-1, 0, 0))
        g.sheet(o, uu, (0, 0, 1), cuts(0, b - a, 0.5, [(b - a) / 2]), cuts(0, hi, 0.5), "door")
        for x in (a, b, (a + b) / 2):
            g.box((x - 0.04, min(dy, y - s * 0.02), 0), (x + 0.04, max(dy, y - s * 0.02), hi), "door", 0.8)
        g.box((a, min(dy, y - s * 0.02), hi - 0.04), (b, max(dy, y - s * 0.02), hi + 0.05), "door", 0.8)
        for p, q, z, t, near, far in ((a - 0.3, b + 0.3, -0.2, hi + 0.3, 0.11, 0.3), (a - 0.3, a - 0.03, -0.2, hi + 0.3, 0.005, 0.12), (b + 0.03, b + 0.3, -0.2, hi + 0.3, 0.005, 0.12), (a, b, hi + 0.04, hi + 0.3, 0.005, 0.12)):
            g.box((p, min(y + s * near, y + s * far), z), (q, max(y + s * near, y + s * far), t), "door", 1.2)  # keeps the sky out of the reveal


def roof(g):
    slope = math.hypot(Y, RIDGE - EAVES)
    for s in (1, -1):
        v = np.array([0, s * Y, EAVES - RIDGE]) / slope
        u = (1, 0, 0) if s < 0 else (-1, 0, 0)
        g.sheet((0, 0, RIDGE), u, v, cuts(-X, X, 0.9, BAYS), cuts(0, slope, 0.8), "roof") if s > 0 else g.sheet((0, 0, RIDGE), u, v, cuts(-X, X, 0.9, BAYS), cuts(0, slope, 0.8), "roof")
        for k in (0.16, 0.38, 0.6, 0.82):  # purlins
            y, z = s * Y * k, RIDGE + (EAVES - RIDGE) * k - 0.1
            g.box((-X, y - 0.04, z - 0.09), (X, y + 0.04, z), "truss", 1.6)
    for x in BAYS:
        top = lambda y: RIDGE - 0.24 + (EAVES - RIDGE) * abs(y) / Y
        low = lambda y: 6.78 - 0.75 * (abs(y) / Y) ** 2  # gently arched bottom chord
        ys = np.linspace(-Y, Y, 13)
        for a, b in zip(ys, ys[1:]):
            for fn, r in ((top, 0.055), (low, 0.05)):
                g.tube((x, a, fn(a)), (x, b, fn(b)), r, "truss", 6, 0.7)
        for i, y in enumerate(ys[1:-1], 1):
            g.tube((x, y, low(y)), (x, y, top(y)), 0.026, "truss", 5, 0.9)
            o = ys[i + 1] if y < 0 else ys[i - 1]
            if abs(y) > 0.1:
                g.tube((x, y, low(y)), (x, o, top(o)), 0.022, "truss", 5, 0.9)
        for s in (1, -1):  # wall columns
            g.box((x - 0.11, min(s * Y, s * (Y - 0.13)), 2.6), (x + 0.11, max(s * Y, s * (Y - 0.13)), EAVES), "truss", 0.7, skip="+y" if s > 0 else "-y")
    for x in (-8, -4, 0, 4, 8):
        for y in (-2.7, 2.7):
            z = 6.02
            g.tube((x, y, z + 0.36), (x, y, 7.6), 0.012, "steel", 5, 1.5)
            g.tube((x, y, z), (x, y, z + 0.22), 0.30, "housing", 20, 0.3, r2=0.12)
            g.tube((x, y, z + 0.22), (x, y, z + 0.38), 0.10, "housing", 12, 0.3, caps=True)
            a = np.linspace(0, 2 * np.pi, 20, endpoint=False)
            v = np.concatenate([[[x, y, z + 0.03]], np.stack([x + 0.28 * np.cos(a), y + 0.28 * np.sin(a), np.full(20, z + 0.03)], 1)])
            g.add(v, (0, 0, -1), [[0, 1 + (j + 1) % 20, 1 + j] for j in range(20)], "lamp")


def ends(g):
    h, f, t, deep = STAGE["half"], STAGE["floor"], STAGE["top"], STAGE["deep"]
    gable = lambda y: RIDGE + (EAVES - RIDGE) * np.abs(y) / Y
    for s in (1, -1):
        x = s * X
        u = (0, -1, 0) if s > 0 else (0, 1, 0)  # u x z points inwards
        hole = [(-h, h, -1, t)] if s > 0 else [(-1.3, 1.3, -1, 2.35)]
        ys = cuts(-Y, Y, 0.6, [-h, h, 0, -1.3, 1.3])
        g.sheet((x, 0, 0), u, (0, 0, 1), ys, cuts(0, 2.55, 0.55, [2.35]), "panel", holes=hole)
        g.sheet((x, 0, 0), u, (0, 0, 1), ys, cuts(2.55, EAVES, 0.6, [t]), "plaster", holes=hole)

        def peak(a, b, p, n):
            p = p.copy()
            p[..., 2] = EAVES + (gable(p[..., 1]) - EAVES) * b
            return p, n
        g.sheet((x, 0, 0), u, (0, 0, 1), ys, np.linspace(0, 1, 4), "plaster", shape=peak)
        for lo, hi in ((-Y, -h), (h, Y)) if s > 0 else ((-Y, -1.3), (1.3, Y)):
            g.box((min(x, x - s * 0.07), lo, 2.5), (max(x, x - s * 0.07), hi, 2.6), "trim", 0.8)
            g.box((min(x, x - s * 0.03), lo, 0), (max(x, x - s * 0.03), hi, 0.12), "trim", 0.8)
    # ---- stage
    g.sheet((X, 0, 0), (0, -1, 0), (0, 0, 1), cuts(-h, h, 0.6), cuts(0, f, 0.4), "trim")
    for k in np.linspace(-h, h, 8):
        g.box((X - 0.025, k - 0.035, 0.05), (X, k + 0.035, f - 0.06), "panel", 0.9)
    g.box((X - 0.09, -h - 0.02, f - 0.06), (X + 0.02, h + 0.02, f + 0.005), "trim", 0.6)
    g.sheet((X, 0, f), (1, 0, 0), (0, 1, 0), cuts(0, deep, 0.45), cuts(-h - 1, h + 1, 0.6), "stagefloor")
    g.sheet((X + deep, 0, f), (0, -1, 0), (0, 0, 1), np.linspace(-h - 1, h + 1, 90), even(0, 4.6, 0.6), "backdrop", shape=folds(0.07, 26, 0, axis=0))
    g.sheet((X, 0, 5.4), (0, 1, 0), (1, 0, 0), even(-h - 1, h + 1, 0.8), even(0, deep, 0.8), "backdrop")
    for s in (1, -1):
        g.sheet((X, s * (h + 1), f), (s, 0, 0), (0, 0, 1), even(0, deep, 0.6) if s > 0 else even(-deep, 0, 0.6), even(0, 4.6, 0.6), "backdrop")
        # Main curtain drawn to the sides, and the frame around the opening.
        o = (X + 0.42, s * h + (0 if s > 0 else 1.75), f + 0.02)
        g.sheet(o, (0, -1, 0), (0, 0, 1), np.linspace(0, 1.75, 84), even(0, t - f + 0.3, 0.4), "velvet", shape=folds(0.075, 9.5, 0.6 * s, axis=0, sway=0.5))
        g.box((X - 0.08, min(s * h, s * (h + 0.26)), 0), (X + 0.14, max(s * h, s * (h + 0.26)), t + 0.26), "trim", 0.6)
    g.box((X - 0.08, -h, t), (X + 0.14, h, t + 0.26), "trim", 0.6)
    g.sheet((X + 0.3, 0, t - 0.62), (0, -1, 0), (0, 0, 1), np.linspace(-h, h, 150), even(0, 0.75, 0.38), "velvet", shape=folds(0.05, 25, 0, axis=0))
    g.box((X + 0.29, -h, t - 0.66), (X + 0.31, h, t - 0.61), "drape", 0.8)
    for s in (1, -1):  # steps up to the stage
        for k in range(4):
            y0, y1 = sorted((s * (h - 0.15), s * (h - 1.25)))
            g.box((X - 0.28 * (4 - k), y0, 0), (X, y1, f * (k + 1) / 5), "trim", 0.6, skip="-z +x")
    # ---- entrance and hoop on the other end
    g.sheet((-X - 0.1, 0, 0), (0, 1, 0), (0, 0, 1), cuts(-1.3, 1.3, 0.5, [0]), cuts(0, 2.35, 0.5), "door")
    for y in (-1.3, 0, 1.3):
        g.box((-X - 0.1, y - 0.045, 0), (-X + 0.03, y + 0.045, 2.4), "door", 0.8)
    g.box((-X - 0.1, -1.3, 2.32), (-X + 0.03, 1.3, 2.42), "door", 0.8)
    g.box((-X - 0.3, -1.6, -0.2), (-X - 0.11, 1.6, 2.7), "door", 1.2)
    for p, q, z in ((-1.6, -1.33, -0.2), (1.33, 1.6, -0.2), (-1.33, 1.33, 2.41)):
        g.box((-X - 0.12, p, z), (-X - 0.005, q, 2.7), "door", 1.2)
    hoop(g, -X + 1.25, 1, 2.9)
    for y in (-0.55, 0.55):
        g.tube((-X, y, 3.9), (-X + 1.2, y * 0.7, 3.75), 0.035, "steel", 6)
        g.tube((-X, y, 3.0), (-X + 1.2, y * 0.7, 3.1), 0.035, "steel", 6)


def hoop(g, x, s, z):
    g.box((x - 0.02, -0.9, z), (x + 0.02, 0.9, z + 1.05), "board", 0.4)
    for lo, hi in (((-0.9, z), (0.9, z + 0.06)), ((-0.9, z + 0.99), (0.9, z + 1.05)), ((-0.9, z), (-0.84, z + 1.05)), ((0.84, z), (0.9, z + 1.05)),
                   ((-0.3, z + 0.15), (0.3, z + 0.2)), ((-0.3, z + 0.58), (0.3, z + 0.63)), ((-0.3, z + 0.15), (-0.25, z + 0.63)), ((0.25, z + 0.15), (0.3, z + 0.63))):
        g.box((min(x, x + s * 0.024), lo[0], lo[1]), (max(x, x + s * 0.024), hi[0], hi[1]), "rim", 1)
    c, r = np.array([x + s * 0.4, 0, z + 0.15]), 0.225
    a = np.linspace(0, 2 * np.pi, 25)
    for p, q in zip(a, a[1:]):
        g.tube(c + r * np.array([math.cos(p), math.sin(p), 0]), c + r * np.array([math.cos(q), math.sin(q), 0]), 0.012, "rim", 5)
    g.tube((x, 0, z + 0.13), (x + s * 0.19, 0, z + 0.15), 0.03, "rim", 6)


def props(g):
    # Net posts with pads, just outside the side lines. They throw live shadows.
    g.casting = True
    for s in (1, -1):
        y = s * 3.12
        g.tube((0, y, 0), (0, y, 1.62), 0.032, "steel", 12, 0.3, caps=True)
        g.tube((0, y, 0.05), (0, y, 1.32), 0.085, "pad", 16, 0.25, caps=True)
        g.tube((0, y, 0), (0, y, 0.02), 0.17, "steel", 20, 0.3, caps=True)
        g.box((-0.035, y - 0.05, 1.42), (0.035, y + 0.05, 1.53), "steel", 0.3)
    # Referee's stand behind the sunny post.
    for x in (-0.24, 0.24):
        for a, b in (((x, 3.55, 0), (x * 0.8, 3.78, 1.12)), ((x, 4.35, 0), (x * 0.8, 4.12, 1.12))):
            g.tube(a, b, 0.018, "steel", 6, 0.4)
        g.tube((x * 0.8, 4.12, 1.12), (x * 0.8, 4.12, 1.75), 0.016, "steel", 6, 0.4)
        g.tube((x * 0.8, 3.72, 1.62), (x * 0.8, 4.12, 1.7), 0.016, "steel", 6, 0.4)
    for z in (0.28, 0.56, 0.84):
        y = 3.55 + 0.23 * z / 1.12
        g.tube((-0.22, y, z), (0.22, y, z), 0.014, "steel", 6, 0.4)
    g.box((-0.25, 3.72, 1.1), (0.25, 4.18, 1.15), "pad", 0.25)
    g.tube((-0.2, 4.12, 1.72), (0.2, 4.12, 1.72), 0.016, "steel", 6, 0.4)
    # Ball cart near the home end line, benches for both teams on the shady side.
    cx, cy = -5.9, -4.6
    for a in (-0.42, 0.42):
        for b in (-0.3, 0.3):
            g.tube((cx + a * 0.8, cy + b * 0.8, 0.08), (cx + a, cy + b, 0.98), 0.014, "steel", 6, 0.4)
            g.ball((cx + a * 0.8, cy + b * 0.8, 0.045), 0.045, "rubber", 8)
    for z, k in ((0.98, 1.0), (0.5, 0.9), (0.42, 0.88)):
        for p, q in (((-0.42, -0.3), (0.42, -0.3)), ((0.42, -0.3), (0.42, 0.3)), ((0.42, 0.3), (-0.42, 0.3)), ((-0.42, 0.3), (-0.42, -0.3))):
            g.tube((cx + p[0] * k, cy + p[1] * k, z), (cx + q[0] * k, cy + q[1] * k, z), 0.012, "steel", 6, 0.4)
    g.box((cx - 0.38, cy - 0.27, 0.42), (cx + 0.38, cy + 0.27, 0.45), "canvas", 0.3)
    for x0 in (-3.6, 1.7):
        g.box((x0, -5.02, 0.40), (x0 + 1.9, -4.7, 0.44), "vault", 0.3)
        for x in (x0 + 0.2, x0 + 1.7):
            g.tube((x, -4.98, 0), (x, -4.98, 0.4), 0.016, "steel", 6, 0.3)
            g.tube((x, -4.74, 0), (x, -4.74, 0.4), 0.016, "steel", 6, 0.3)
            g.tube((x, -4.98, 0.02), (x, -4.74, 0.02), 0.016, "steel", 6, 0.3)
    g.casting = False
    # Corner by the stage: vaulting box, mats, a rolled mat, brooms.
    vx, vy = 9.9, -5.35
    for k in range(5):
        w = 0.98 - 0.10 * k
        g.box((vx - 0.42 * w - 0.02, vy - 0.75, 0.24 * k), (vx + 0.42 * w + 0.02, vy + 0.75, 0.24 * k + 0.225), "vault", 0.3)
        g.box((vx - 0.42 * w, vy - 0.73, 0.24 * k + 0.225), (vx + 0.42 * w, vy + 0.73, 0.24 * k + 0.24), "trim", 0.5)
    g.box((vx - 0.24, vy - 0.76, 1.2), (vx + 0.24, vy + 0.76, 1.3), "canvas", 0.3)
    for k in range(6):
        off = 0.05 * math.sin(k * 2.3)
        g.box((7.2 + off, -6.9, 0.06 * k), (9.0 + off, -5.75 + off, 0.06 * k + 0.055), "mat" if k % 3 else "canvas", 0.4)
    g.tube((7.35, -6.3, 0.62), (8.85, -6.3, 0.62), 0.24, "mat", 18, 0.3, caps=True)
    for k in range(3):  # leaning mops
        g.tube((10.9 + 0.16 * k, -7.12, 1.5), (10.9 + 0.17 * k, -6.75, 0.06), 0.013, "vault", 6, 0.5)
        g.box((10.72 + 0.17 * k, -6.8, 0.0), (11.02 + 0.17 * k, -6.7, 0.07), "canvas", 0.3)
    # Folding chairs against the shady wall.
    for k in range(7):
        x = 1.0 + 0.34 * k
        g.box((x, -7.12, 0.42), (x + 0.30, -6.86, 0.45), "pad", 0.3)
        g.box((x, -7.14, 0.62), (x + 0.30, -7.11, 0.86), "pad", 0.3)
        for a in (0.02, 0.28):
            g.tube((x + a, -7.14, 0), (x + a, -7.12, 0.86), 0.011, "steel", 5, 0.5)
            g.tube((x + a, -6.84, 0), (x + a, -7.05, 0.43), 0.011, "steel", 5, 0.5)


def decals(g):
    """Textured surfaces. uv picks a cell of the decal sheet: u in 0..1, v in cell + 0..1."""
    def put(origin, u, v, w, h, cell, sag=0.0, n=14):
        first = g.count

        def shape(a, b, p, nn):
            p = p.copy()
            t = a / w
            p += np.asarray(np.cross(u, v))[None, None] * (0.012 * np.sin(t * 23) + 0.008 * np.sin(t * 9 + b * 5))[..., None] * (1 if sag else 0)
            return p, nn
        g.sheet(origin, u, v, np.linspace(0, w, n), np.linspace(0, h, 4), "decal", uv=True, shape=shape)
        uv = g.uv[-1].copy()
        uv[:, 1] = cell + 0.002 + 0.996 * uv[:, 1]
        g.uv[-1] = uv
        return first
    # Long banners on both railings, facing the court; the motto over the stage; a clock.
    put((3.6, -Y + GALLERY["deep"] + 0.05, 3.2), (-1, 0, 0), (0, 0, 1), 7.2, 0.78, 0, 1, 40)
    put((-3.6, Y - GALLERY["deep"] - 0.05, 3.2), (1, 0, 0), (0, 0, 1), 7.2, 0.78, 1, 1, 40)
    put((X - 0.03, 3.3, 5.16), (0, -1, 0), (0, 0, 1), 6.6, 0.82, 2, 0, 24)
    put((X - 0.045, 0.42, 6.55), (0, -1, 0), (0, 0, 1), 0.84, 0.84, 3, 0, 3)
    put((-X + 0.03, -5.6, 1.05), (0, 1, 0), (0, 0, 1), 2.4, 1.15, 4, 0, 6)


def scene():
    floor, rest = Mesh(), Mesh()
    us = cuts(-X, X, 0.3)
    vs = cuts(-Y, Y, 0.3)
    floor.sheet((0, 0, 0), (1, 0, 0), (0, 1, 0), us, vs, "floor")
    for s in (1, -1):
        wall_y(rest, s)
    roof(rest)
    ends(rest)
    decals(rest)
    props(rest)
    return floor, rest


def to_blender(name, g):
    v, f = np.concatenate(g.v), np.concatenate(g.f)
    me = bpy.data.meshes.new(name)
    me.from_pydata(v.tolist(), [], f.tolist())
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    mats = np.concatenate(g.m)
    used = np.unique(mats)
    for i in used:
        m = bpy.data.materials.new(MATERIALS[i][0])
        m.use_nodes = True
        nt = m.node_tree
        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        d = nt.nodes.new("ShaderNodeBsdfDiffuse")
        d.inputs["Color"].default_value = (*MATERIALS[i][1], 1)
        nt.links.new(d.outputs[0], out.inputs[0])
        me.materials.append(m)
    lookup = {k: j for j, k in enumerate(used)}
    me.polygons.foreach_set("material_index", [lookup[mats[t[0]]] for t in f])
    n = np.concatenate(g.n)
    # Faces must look the way their normals say.
    e = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    wrong = (e * n[f].sum(1)).sum(1) < 0
    print(name, "verts", len(v), "tris", len(f), "faces turned the wrong way", int(wrong.sum()))
    return ob


def lights(kind):
    for o in [o for o in bpy.data.objects if o.type == "LIGHT"]:
        bpy.data.objects.remove(o)
    world = bpy.context.scene.world or bpy.data.worlds.new("w")
    bpy.context.scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background") or world.node_tree.nodes.new("ShaderNodeBackground")
    bg.inputs[0].default_value = (1, 1, 1, 1)
    bg.inputs[1].default_value = 1.0 if kind == "sky" else 0.0
    if kind in SUNS:
        el, az = (math.radians(k) for k in SUNS[kind])
        to = np.array([math.cos(el) * math.sin(az), math.cos(el) * math.cos(az), math.sin(el)])
        l = bpy.data.lights.new("sun", "SUN")
        l.energy, l.angle = 1.0, math.radians(0.6)
        o = bpy.data.objects.new("sun", l)
        from mathutils import Vector
        o.rotation_euler = Vector(to).to_track_quat("Z", "Y").to_euler()
        bpy.context.collection.objects.link(o)
    if kind == "sky":  # tell the path tracer where the openings are
        for s in (1, -1):
            for m in (-8, -4, 0, 4, 8):
                l = bpy.data.lights.new("portal", "AREA")
                l.shape, l.size, l.size_y = "RECTANGLE", 2 * WINDOW["half"], WINDOW["hi"] - WINDOW["lo"]
                l.cycles.is_portal = True
                o = bpy.data.objects.new("portal", l)
                o.location = (m, s * (Y + 0.3), (WINDOW["hi"] + WINDOW["lo"]) / 2)
                o.rotation_euler = (math.radians(-90 if s > 0 else 90), 0, 0)
                bpy.context.collection.objects.link(o)
    if kind == "lamps":
        for x in (-8, -4, 0, 4, 8):
            for y in (-2.7, 2.7):
                l = bpy.data.lights.new("lamp", "AREA")
                l.shape, l.size, l.energy = "DISK", 0.5, 10.0
                o = bpy.data.objects.new("lamp", l)
                o.location = (x, y, 5.98)
                bpy.context.collection.objects.link(o)


def bake(obs, kind):
    lights(kind)
    sc = bpy.context.scene
    sc.render.bake.target = "VERTEX_COLORS"
    out = []
    for ob in obs:
        me = ob.data
        a = me.color_attributes.new(kind, "FLOAT_COLOR", "POINT")
        me.color_attributes.active_color = a
        bpy.ops.object.select_all(action="DESELECT")
        ob.select_set(True)
        bpy.context.view_layer.objects.active = ob
        bpy.ops.object.bake(type="DIFFUSE", pass_filter={"INDIRECT"} if kind in SUNS else {"DIRECT", "INDIRECT"}, target="VERTEX_COLORS")
        c = np.zeros(len(me.vertices) * 4)
        me.color_attributes[kind].data.foreach_get("color", c)
        out.append(c.reshape(-1, 4)[:, :3])
        print("baked", kind, ob.name, "mean", out[-1].mean(0).round(5), "max", out[-1].max().round(4), flush=True)
    return out


def smooth(values, g, rounds=2):
    """Even out sampling noise along each surface (vertices are only shared inside a surface)."""
    f = np.concatenate(g.f)
    e = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])
    e = np.unique(np.sort(e, 1), axis=0)
    v = np.concatenate(g.v)
    w = 1 / (0.05 + np.linalg.norm(v[e[:, 0]] - v[e[:, 1]], axis=1)) ** 2
    for _ in range(rounds):
        acc, tot = values * 40.0, np.full(len(values), 40.0)
        for a, b in ((0, 1), (1, 0)):
            np.add.at(acc, e[:, a], values[e[:, b]] * w[:, None])
            np.add.at(tot, e[:, a], w)
        values = acc / tot[:, None]
    return values


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    try:
        prefs.compute_device_type = "METAL"
        prefs.get_devices()
        for d in prefs.devices:
            d.use = d.type == "METAL"
        sc.cycles.device = "GPU"
    except Exception as err:  # any other machine: the CPU does it too
        print("no GPU:", err)
    sc.cycles.samples = SAMPLES
    sc.cycles.use_denoising = False
    sc.cycles.use_adaptive_sampling = False
    sc.cycles.max_bounces = sc.cycles.diffuse_bounces = 8
    sc.cycles.sample_clamp_indirect = 0
    floor, rest = scene()
    obs = [to_blender("floor", floor), to_blender("gym", rest)]
    sets, scales = [], []
    for kind in ("gold", "low", "sky", "lamps"):
        parts = [smooth(np.maximum(c, 0), g) for c, g in zip(bake(obs, kind), (floor, rest))]
        c = np.concatenate(parts)
        top = float(np.percentile(c, 99.8))
        scales.append(top)
        sets.append(np.round(np.sqrt(np.clip(c / top, 0, 1)) * 255).astype(np.uint8))
    v, n = np.concatenate(floor.v + rest.v), np.concatenate(floor.n + rest.n)
    m, uv = np.concatenate(floor.m + rest.m), np.concatenate(floor.uv + rest.uv)
    f0, f1 = np.concatenate(floor.f), np.concatenate(rest.f) + floor.count
    cast = np.concatenate(rest.cast)
    f1 = np.concatenate([f1[~cast], f1[cast]])
    # Triangles always wind the way the normal looks.
    f = np.concatenate([f0, f1])
    e = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    bad = (e * n[f].sum(1)).sum(1) < 0
    f[bad] = f[bad][:, ::-1]
    size = 17.0
    parts = {
        "pos": np.round(v / size * 32767).astype("<i2"),
        "nrm": np.round(n * 127).astype(np.int8),
        "mat": m.astype(np.uint8),
        "uv": np.round(uv / 8 * 65535).astype("<u2"),
        "light": np.concatenate(sets, 1),
        "idx": f.astype("<u4") if len(v) > 65535 else f.astype("<u2"),
    }
    blob, at = b"", {}
    for k, a in parts.items():
        blob += b"\0" * (-len(blob) % 4)
        at[k] = len(blob)
        blob += a.tobytes()
    (HERE / "raw").mkdir(exist_ok=True)
    (HERE / "raw/gym.bin").write_bytes(blob)
    meta = {
        "verts": len(v), "size": size, "at": at, "wide": len(v) > 65535,
        "floor": [0, len(f0) * 3], "walls": [len(f0) * 3, int((~cast).sum()) * 3], "cast": [(len(f0) + int((~cast).sum())) * 3, int(cast.sum()) * 3],
        "light": {"names": ["gold", "low", "sky", "lamps"], "scale": [round(s, 6) for s in scales]},
        "suns": {k: list(s) for k, s in SUNS.items()},
        "room": {"x": X, "y": Y, "eaves": EAVES, "ridge": RIDGE, "bays": [-8, -4, 0, 4, 8], "window": WINDOW, "gallery": GALLERY, "stage": STAGE},
        "materials": [[name, *[round(k, 4) for k in c], r, me] for name, c, r, me in MATERIALS],
    }
    (HERE / "raw/gym.json").write_text(json.dumps(meta, separators=(",", ":")) + "\n")
    print("gym.bin", len(blob), "bytes;", len(v), "vertices,", len(f), "triangles; scales", scales, "- now run: node tools/pack.mjs")


if __name__ == "__main__":
    main()

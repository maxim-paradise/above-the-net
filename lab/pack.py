"""Pack networks for the page: one byte per weight, with a scale for every neuron.

  python lab/pack.py <out> <checkpoint> [<checkpoint> ...]
"""
import sys
import numpy as np


def read(path):
  b = open(path, "rb").read()
  magic, obs, act, *h = np.frombuffer(b, np.int32, 6)
  assert magic == 0x31544E47
  steps, at = int(np.frombuffer(b, np.int64, 1, 32)[0]), 32 + 24 + 32 + 8 + 16 * obs
  m, k = np.frombuffer(b, np.float32, 2 * obs, at).reshape(2, obs)
  at += 8 * obs
  size, layers = [obs, *h, act], []
  for i, o in zip(size, size[1:]):
    layers.append((np.frombuffer(b, np.float32, i * o, at).reshape(i, o), np.frombuffer(b, np.float32, o, at + 4 * i * o)))
    at += 4 * (i + 1) * o
  return steps, m, k, layers


def pack(m, k, layers):
  out = [m, k]
  for w, b in layers:
    s = np.maximum(np.abs(w).max(0), 1e-9) / 127
    out += [s.astype(np.float32), b, np.round(w / s).astype(np.int8)]
  return b"".join(np.ascontiguousarray(a).tobytes() for a in out)


if __name__ == "__main__":
  with open(sys.argv[1], "wb") as f:
    for p in sys.argv[2:]:
      steps, m, k, layers = read(p)
      n = f.write(pack(m, k, layers))
      print(f"{p}: {steps / 1e6:.0f} M steps, {n} bytes")

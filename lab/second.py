"""The exam once more, in MuJoCo instead of lab/sim.h.

  python lab/second.py <book> <checkpoint> [threads]
"""
import subprocess
import sys
import tempfile
from pathlib import Path

import mujoco

HERE = Path(__file__).resolve().parent
LIBS = Path(mujoco.__file__).parent


def main():
  book, net, threads = sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else "4"
  lib = next(p for p in sorted(LIBS.glob("libmujoco.*")) if p.suffix in (".dylib", ".so") or ".so." in p.name)
  include = Path(mujoco.HEADERS_DIR).parent if Path(mujoco.HEADERS_DIR).name == "mujoco" else Path(mujoco.HEADERS_DIR)
  out = Path(tempfile.mkdtemp()) / "second"
  blas = ["-DACCELERATE_NEW_LAPACK", "-framework", "Accelerate", "-Wl,-headerpad_max_install_names"] if sys.platform == "darwin" else []
  subprocess.run(["clang", "-O2", "-w", f"-I{include}", f"-I{HERE}", "-o", out, HERE / "second.c", lib, f"-Wl,-rpath,{LIBS}", "-lm", "-lpthread", *blas], check=True)
  if sys.platform == "darwin":  # the library thinks it lives in a framework
    name = subprocess.run(["otool", "-D", lib], capture_output=True, text=True, check=True).stdout.split()[-1]
    subprocess.run(["install_name_tool", "-change", name, lib, out], check=True, stderr=subprocess.DEVNULL)
    subprocess.run(["codesign", "-s", "-", "-f", out], check=True, stderr=subprocess.DEVNULL)
  sys.exit(subprocess.run([out, book, net, HERE / "g1.xml", threads]).returncode)


if __name__ == "__main__":
  main()

// The simulator behind a plain C interface, for lab/check.py.
#include "sim.h"
static Sim s;
/** in: qpos (7 + 29 + 7), qvel (6 + 29 + 6) as MuJoCo orders them, ctrl; steps `n` times and writes the state back. */
void run(double *q, double *v, const double *u, int n) {
  s.pos = V(q[0], q[1], q[2]); for (int i = 0; i < 4; i++) s.rot[i] = q[3 + i];
  for (int i = 0; i < NJ; i++) { s.q[i] = q[7 + i]; s.dq[i] = v[6 + i]; s.aim[i] = u[i]; }
  double *b = q + 7 + NJ, *c = v + 6 + NJ;
  s.ball = V(b[0], b[1], b[2]); s.ballv = V(c[0], c[1], c[2]);
  mat R = matrix(s.rot);
  s.vel = V(v[0], v[1], v[2]); s.spin = turn(&R, V(v[3], v[4], v[5])); real t[4] = {b[3], b[4], b[5], b[6]}; mat B = matrix(t); s.ballw = turn(&B, V(c[3], c[4], c[5])); // MuJoCo counts spin in the body's own axes
  for (int i = 0; i < n; i++) step(&s, STEP);
  R = matrix(s.rot);
  vec w = unturn(&R, s.spin);
  q[0] = s.pos.x; q[1] = s.pos.y; q[2] = s.pos.z; for (int i = 0; i < 4; i++) q[3 + i] = s.rot[i];
  v[0] = s.vel.x; v[1] = s.vel.y; v[2] = s.vel.z; v[3] = w.x; v[4] = w.y; v[5] = w.z;
  for (int i = 0; i < NJ; i++) { q[7 + i] = s.q[i]; v[6 + i] = s.dq[i]; }
  b[0] = s.ball.x; b[1] = s.ball.y; b[2] = s.ball.z; c[0] = s.ballv.x; c[1] = s.ballv.y; c[2] = s.ballv.z; w = unturn(&B, s.ballw); c[3] = w.x; c[4] = w.y; c[5] = w.z;
}
void forget(void) { s = (Sim){0}; }
void forces(double *f) { for (int i = 0; i < TOUCHES; i++) for (int e = 0; e < 4; e++) f[i * 4 + e] = s.f[i][e]; }

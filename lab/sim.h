// A small simulator for one G1 and one ball: the part of MuJoCo that this robot needs, about three hundred lines.
//
// Same model, same equations, same order of operations as MuJoCo with the `implicitfast` integrator and pyramidal
// friction, so a step here and a step there agree (lab/check.py puts them side by side). The solver is a projected
// Gauss-Seidel that works on the factorised mass matrix. There are no branches on the state, therefore `real` may be
// a SIMD vector: compiled with -DWIDE=4 one call moves four robots, compiled without it is plain C for the browser.
#pragma once
#include "model.h"

#if defined(WIDE)
typedef float real __attribute__((ext_vector_type(WIDE)));
typedef int bits __attribute__((ext_vector_type(WIDE)));
#define LANES WIDE
typedef float one;
#elif defined(DOUBLE)
typedef double real; typedef int bits; typedef double one;
#define LANES 1
#else
typedef float real; typedef int bits; typedef float one;
#define LANES 1
#endif
#define AT(x, lane) (((one *)&(x))[lane]) // one robot's share of a value
#define FN static inline __attribute__((always_inline))
#ifndef SWEEPS
#define SWEEPS 24 // passes of the contact solver
#endif

// ---------------------------------------------------------------- numbers
#ifdef WIDE
FN real sel(bits m, real a, real b) { return (real)((m & (bits)a) | (~m & (bits)b)); }
FN int any(bits m) { return __builtin_reduce_or(m) != 0; }
#else
FN real sel(bits m, real a, real b) { return m ? a : b; }
FN int any(bits m) { return m != 0; }
#endif
FN real least(real a, real b) { return __builtin_elementwise_min(a, b); }
FN real most(real a, real b) { return __builtin_elementwise_max(a, b); }
FN real size(real a) { return __builtin_elementwise_abs(a); }
FN real root(real a) { return __builtin_elementwise_sqrt(a); }
FN real within(real x, real lo, real hi) { return least(most(x, lo), hi); }
FN void sincos1(real x, real *s, real *c) {
  real n = __builtin_elementwise_floor(x * 0.3183098861837907f + 0.5f), r = (x - n * 3.140625f) - n * 9.676535897932e-4f, q = r * r;
  real sign = 1 - 2 * (n - 2 * __builtin_elementwise_floor(n * 0.5f));
  *s = sign * r * (1 + q * (-1 / 6.f + q * (1 / 120.f + q * (-1 / 5040.f + q * (1 / 362880.f - q * (1 / 39916800.f))))));
  *c = sign * (1 + q * (-0.5f + q * (1 / 24.f + q * (-1 / 720.f + q * (1 / 40320.f + q * (-1 / 3628800.f + q * (1 / 479001600.f)))))));
}
typedef struct { real x, y, z; } vec;
typedef struct { vec a, b, c; } mat; // columns
typedef struct { real xx, yy, zz, xy, xz, yz; } sym;
#define V(...) ((vec){__VA_ARGS__})
FN real R1(float x) { return (real)x; }
FN vec fixed(const float *p) { return V(R1(p[0]), R1(p[1]), R1(p[2])); }
FN vec add(vec a, vec b) { return V(a.x + b.x, a.y + b.y, a.z + b.z); }
FN vec sub(vec a, vec b) { return V(a.x - b.x, a.y - b.y, a.z - b.z); }
FN vec mul(vec a, real k) { return V(a.x * k, a.y * k, a.z * k); }
FN vec more(vec a, vec b, real k) { return V(a.x + b.x * k, a.y + b.y * k, a.z + b.z * k); }
FN real dot(vec a, vec b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
FN vec cross(vec a, vec b) { return V(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x); }
FN real length(vec a) { return root(dot(a, a)); }
FN vec pick(bits m, vec a, vec b) { return V(sel(m, a.x, b.x), sel(m, a.y, b.y), sel(m, a.z, b.z)); }
FN vec turn(const mat *m, vec v) { return more(more(mul(m->a, v.x), m->b, v.y), m->c, v.z); }
FN vec unturn(const mat *m, vec v) { return V(dot(m->a, v), dot(m->b, v), dot(m->c, v)); }
FN vec times(const sym *s, vec v) { return V(s->xx * v.x + s->xy * v.y + s->xz * v.z, s->xy * v.x + s->yy * v.y + s->yz * v.z, s->xz * v.x + s->yz * v.y + s->zz * v.z); }
FN mat matrix(const real *q) { // w x y z
  real x = q[1] + q[1], y = q[2] + q[2], z = q[3] + q[3], wx = q[0] * x, wy = q[0] * y, wz = q[0] * z, xx = q[1] * x, xy = q[1] * y, xz = q[1] * z, yy = q[2] * y, yz = q[2] * z, zz = q[3] * z;
  return (mat){V(1 - yy - zz, xy + wz, xz - wy), V(xy - wz, 1 - xx - zz, yz + wx), V(xz + wy, yz - wx, 1 - xx - yy)};
}
/** Turn a quaternion by the spin w (world axes) for h seconds. */
FN void spun(real *q, vec w, one h) {
  real x = w.x * h * 0.5f, y = w.y * h * 0.5f, z = w.z * h * 0.5f, a = x * x + y * y + z * z;
  real k = 1 - a * (1 / 6.f - a * (1 / 120.f - a * (1 / 5040.f))), c = 1 - a * (0.5f - a * (1 / 24.f - a * (1 / 720.f - a * (1 / 40320.f))));
  x *= k; y *= k; z *= k;
  real r[4] = {c * q[0] - x * q[1] - y * q[2] - z * q[3], c * q[1] + x * q[0] + y * q[3] - z * q[2], c * q[2] - x * q[3] + y * q[0] + z * q[1], c * q[3] + x * q[2] - y * q[1] + z * q[0]};
  real n = 1 / root(r[0] * r[0] + r[1] * r[1] + r[2] * r[2] + r[3] * r[3]);
  for (int i = 0; i < 4; i++) q[i] = r[i] * n;
}

// ---------------------------------------------------------------- the machine
enum { TOUCHES = SOLES + 3 * SHAPES + PAIRS + NJ + 1 }; // everything that may press on something
typedef struct {
  vec pos, vel, spin; real rot[4], q[NJ], dq[NJ]; // pelvis: place, speed, spin in world axes, turn; joints
  vec ball, ballv, ballw;
  real aim[NJ];                                   // where the motors want to be
  vec shove;                                      // a force on the pelvis
  real f[TOUCHES][4];                             // what pressed in the last step, also the first guess for the next
  mat R[NB]; vec p[NB], axis[NB], w[NB], v[NB];   // links: turn, place, joint axis, spin, speed
  real torque[NJ];
} Sim;
static const float GRAVITY = 9.81f, DRAG = 0.032f, LIFT = 0.004f, GRIP = 0.8f, HOLD = 0.5f, SKID = 0.6f;
// The world the robots live in. On the page an engineer may change it while they play, so there it is a variable; the
// trainer is compiled without KNOBS and pays nothing. What the coach believes about the world (`need`) never changes.
#ifdef KNOBS
static struct { float gravity, air, grip, ball, load, strength; } world = {9.81f, 1, 0.8f, 0.27f, 0, 1};
#define PULL world.gravity
#define AIR world.air
#define FLOOR_GRIP world.grip
#define BALL_KG world.ball
#define MUSCLE(j) (TORQUE[j] * world.strength)
#define HEFT(i) (MASS[i] + (i == L_TORSO ? world.load : 0)) // a backpack
#else
#define PULL GRAVITY
#define AIR 1
#define FLOOR_GRIP GRIP
#define BALL_KG BALL_M
#define MUSCLE(j) TORQUE[j]
#define HEFT(i) MASS[i]
#endif
#define BALL_I (2 / 3.f * BALL_KG * 0.105f * 0.105f)

/** Where every link is and how it moves. */
static void look(Sim *s) {
  s->R[0] = matrix(s->rot); s->p[0] = s->pos; s->w[0] = s->spin; s->v[0] = s->vel; s->axis[0] = V(R1(0), R1(0), R1(0));
  for (int i = 1; i < NB; i++) {
    const int up = PARENT[i];
    const mat *U = &s->R[up];
    const float *r = ROT[i];
    vec off = turn(U, fixed(POS[i])), c[3], a = turn(U, V(R1(r[0]), R1(r[3]), R1(r[6]))), b = turn(U, V(R1(r[1]), R1(r[4]), R1(r[7]))), d = cross(a, b);
    real sn, cs;
    sincos1(s->q[i - 1], &sn, &cs);
    const int k = AXIS[i], k1 = (k + 1) % 3, k2 = (k + 2) % 3;
    vec o[3] = {a, b, d};
    c[k] = o[k]; c[k1] = more(mul(o[k1], cs), o[k2], sn); c[k2] = more(mul(o[k2], cs), o[k1], -sn);
    s->R[i] = (mat){c[0], c[1], c[2]};
    s->p[i] = add(s->p[up], off);
    s->axis[i] = o[k];
    s->w[i] = more(s->w[up], o[k], s->dq[i - 1]);
    s->v[i] = add(s->v[up], cross(s->w[up], off));
  }
}
FN vec place(const Sim *s, int link, const float *p) { return add(s->p[link], turn(&s->R[link], fixed(p))); }
FN vec speed(const Sim *s, int link, vec at) { return add(s->v[link], cross(s->w[link], sub(at, s->p[link]))); }

// ---------------------------------------------------------------- the solver
enum { ROWS = 72 };
static const int UP[NV] = {-1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 5, 12, 13, 14, 15, 16, 5, 18, 19, 20, 21, 22, 23, 24, 25, 26, 20, 28, 29, 30, 31, 32, 33};
typedef struct {
  int id, link, other, n, dof[NV], rows; // touching bodies: links, -1 floor, -2 ball; the dofs that feel it
  real W[3][NV], ball[3][6];             // normal and two tangents, seen through the factorised mass matrix
  real want[3], A[6], inv[4], R, mu, on;
} Touch;
typedef struct { real M[NV][NV], y[NV], yb[6], iroot[NV]; Touch t[ROWS]; int n; } Work;

/** Mass matrix (lower part, only where links are related) and the forces that gravity and spin need. */
static void weigh(Sim *s, real M[NV][NV], real *bias) {
  real m[NB]; vec h[NB], f[NB], n[NB], al[NB], ac[NB], lever[NB]; sym I[NB];
  const vec O = s->p[0];
  al[0] = V(R1(0), R1(0), R1(0)); ac[0] = V(R1(0), R1(0), R1(PULL));
  for (int i = 0; i < NB; i++) {
    const mat *R = &s->R[i];
    const float *J = INERTIA[i];
    if (i) {
      const int up = PARENT[i];
      vec r = sub(s->p[i], s->p[up]), w = s->w[up];
      al[i] = more(al[up], cross(w, s->axis[i]), s->dq[i - 1]);
      ac[i] = add(ac[up], add(cross(al[up], r), cross(w, cross(w, r))));
      lever[i] = cross(sub(s->p[i], O), s->axis[i]);
    }
    // Inertia in world axes: R J R^T.
    vec a = more(more(mul(R->a, R1(J[0])), R->b, R1(J[3])), R->c, R1(J[4])), b = more(more(mul(R->a, R1(J[3])), R->b, R1(J[1])), R->c, R1(J[5])), c = more(more(mul(R->a, R1(J[4])), R->b, R1(J[5])), R->c, R1(J[2]));
    sym w = {a.x * R->a.x + b.x * R->b.x + c.x * R->c.x, a.y * R->a.y + b.y * R->b.y + c.y * R->c.y, a.z * R->a.z + b.z * R->b.z + c.z * R->c.z,
             a.x * R->a.y + b.x * R->b.y + c.x * R->c.y, a.x * R->a.z + b.x * R->b.z + c.x * R->c.z, a.y * R->a.z + b.y * R->b.z + c.y * R->c.z};
    const real mass = R1(HEFT(i));
    vec e = turn(R, fixed(COM[i])), d = sub(add(s->p[i], e), O);
    f[i] = mul(add(ac[i], add(cross(al[i], e), cross(s->w[i], cross(s->w[i], e)))), mass);
    n[i] = add(add(times(&w, al[i]), cross(s->w[i], times(&w, s->w[i]))), cross(e, f[i]));
    // The same body as seen from the pelvis.
    real q = dot(d, d);
    m[i] = mass; h[i] = mul(d, mass);
    I[i] = (sym){w.xx + mass * (q - d.x * d.x), w.yy + mass * (q - d.y * d.y), w.zz + mass * (q - d.z * d.z), w.xy - mass * d.x * d.y, w.xz - mass * d.x * d.z, w.yz - mass * d.y * d.z};
  }
  for (int i = NB - 1; i > 0; i--) {
    const int up = PARENT[i], k = 5 + i;
    bias[k] = dot(s->axis[i], n[i]);
    f[up] = add(f[up], f[i]); n[up] = add(n[up], add(n[i], cross(sub(s->p[i], s->p[up]), f[i])));
    vec a = s->axis[i], u = lever[i], L = add(times(&I[i], a), cross(h[i], u)), P = add(mul(u, m[i]), cross(a, h[i]));
    M[k][k] = dot(a, L) + dot(u, P) + ARMATURE[i - 1];
    for (int j = up; j > 0; j = PARENT[j]) M[k][5 + j] = dot(s->axis[j], L) + dot(lever[j], P);
    M[k][0] = P.x; M[k][1] = P.y; M[k][2] = P.z; M[k][3] = L.x; M[k][4] = L.y; M[k][5] = L.z;
    m[up] += m[i]; h[up] = add(h[up], h[i]);
    I[up].xx += I[i].xx; I[up].yy += I[i].yy; I[up].zz += I[i].zz; I[up].xy += I[i].xy; I[up].xz += I[i].xz; I[up].yz += I[i].yz;
  }
  const real o = R1(0);
  M[0][0] = M[1][1] = M[2][2] = m[0]; M[1][0] = M[2][0] = M[2][1] = o;
  M[3][0] = o; M[3][1] = -h[0].z; M[3][2] = h[0].y; M[4][0] = h[0].z; M[4][1] = o; M[4][2] = -h[0].x; M[5][0] = -h[0].y; M[5][1] = h[0].x; M[5][2] = o;
  M[3][3] = I[0].xx; M[4][3] = I[0].xy; M[4][4] = I[0].yy; M[5][3] = I[0].xz; M[5][4] = I[0].yz; M[5][5] = I[0].zz;
  bias[0] = f[0].x; bias[1] = f[0].y; bias[2] = f[0].z; bias[3] = n[0].x; bias[4] = n[0].y; bias[5] = n[0].z;
}
// The dofs form chains: pelvis 0-5, legs 6-11 and 12-17, waist 18-20, arms 21-27 and 28-34. A dof only knows those
// before it in its own chain, the pelvis and, on an arm, the waist. CHAINS runs from the hands and feet inwards.
#define CHAINS(DO) DO(28, 35, 1) DO(21, 28, 1) DO(18, 21, 0) DO(12, 18, 0) DO(6, 12, 0) DO(0, 6, 0)
FN void less(real *to, const real *from, real a, int lo, int hi) { for (int j = lo; j < hi; j++) to[j] -= a * from[j]; }
FN void reduce(real M[NV][NV], const int from, const int to, const int waist) {
  for (int k = to - 1; k >= from; k--) {
    real *K = M[k];
    const real d = 1 / K[k];
    for (int i = k - 1; i >= from; i--) { const real a = K[i] * d; less(M[i], K, a, from, i + 1); if (waist) less(M[i], K, a, 18, 21); if (from) less(M[i], K, a, 0, 6); K[i] = a; }
    if (waist) for (int i = 20; i >= 18; i--) { const real a = K[i] * d; less(M[i], K, a, 18, i + 1); less(M[i], K, a, 0, 6); K[i] = a; }
    if (from) for (int i = 5; i >= 0; i--) { const real a = K[i] * d; less(M[i], K, a, 0, i + 1); K[i] = a; }
  }
}
/** M = L^T D L, from the hands and feet to the pelvis: nothing fills in. */
static void factor(real M[NV][NV]) {
#define DO(from, to, waist) reduce(M, from, to, waist);
  CHAINS(DO)
#undef DO
}
/** x = L^-T x and x = L^-1 x. */
FN void inwards(real M[NV][NV], real *x, const int from, const int to, const int waist) {
  for (int k = to - 1; k >= from; k--) { const real a = x[k]; less(x, M[k], a, from, k); if (waist) less(x, M[k], a, 18, 21); if (from) less(x, M[k], a, 0, 6); }
}
FN void outwards(real M[NV][NV], real *x, const int from, const int to, const int waist) {
  for (int k = from; k < to; k++) {
    real a = x[k];
    for (int j = from; j < k; j++) a -= M[k][j] * x[j];
    if (waist) for (int j = 18; j < 21; j++) a -= M[k][j] * x[j];
    if (from) for (int j = 0; j < 6; j++) a -= M[k][j] * x[j];
    x[k] = a;
  }
}
/** One thing presses on another: three directions at the point c. `gap` is negative; friction may lie along a limb. */
static Touch *press(Sim *s, Work *k, int id, int link, int other, vec c, vec n, const vec *along, real gap, float mu, float K, float B, int rows) {
  Touch *t = &k->t[k->n++];
  t->id = id; t->link = link; t->other = other; t->rows = rows; t->n = 0; t->mu = R1(mu); t->on = sel(gap < 0, R1(1), R1(0));
  // The dofs between the pelvis and the touching links, outermost first.
  int a = link >= 0 ? link + 5 : -1, b = other >= 0 ? other + 5 : -1;
  while (a >= 0 || b >= 0) { const int d = a > b ? a : b; t->dof[t->n++] = d; if (a == d) a = UP[a]; if (b == d) b = UP[b]; }
  vec d[3] = {n};
  if (rows == 3) {
    bits up = size(n.y) < 0.5f;
    vec y = along ? *along : V(R1(0), sel(up, R1(1), R1(0)), sel(up, R1(0), R1(1)));
    y = more(y, n, -dot(y, n)); y = mul(y, 1 / length(y));
    d[1] = y; d[2] = cross(n, y);
  }
  // `link` is pushed along n, `other` against it.
  int in[NV] = {0}, out[NV] = {0}, at[NV];
  if (link >= 0) for (int i = link + 5; i >= 0; i = UP[i]) in[i] = 1;
  if (other >= 0) for (int i = other + 5; i >= 0; i = UP[i]) out[i] = 1;
  for (int i = 0; i < t->n; i++) at[t->dof[i]] = i;
  const vec O = s->p[0], still = V(R1(0), R1(0), R1(0)), v = sub(link >= 0 ? speed(s, link, c) : still, other >= 0 ? speed(s, other, c) : other == -2 ? add(s->ballv, cross(s->ballw, sub(c, s->ball))) : still);
  real tran = R1((link >= 0 ? BODY_WEIGHT[link] : 0) + (other >= 0 ? BODY_WEIGHT[other] : other == -2 ? 1 / BALL_KG : 0));
  real x = least(size(gap) * 1000, R1(1)), y = sel(x < 0.5f, 2 * x * x, 1 - 2 * (1 - x) * (1 - x)), imp = 0.9f + 0.05f * y;
  real r = (1 - imp) / imp * tran;
  t->R = rows == 3 ? 2 * mu * mu * r * (1 + mu * mu) : r;
  for (int j = 0; j < rows; j++) {
    real *W = t->W[j];
    vec e = d[j], m = cross(sub(c, O), e);
    for (int i = 0; i < t->n; i++) {
      const int q = t->dof[i], sg = in[q] - out[q];
      if (!sg) { W[i] = R1(0); continue; }
      real J = q > 5 ? dot(e, cross(s->axis[q - 5], sub(c, s->p[q - 5]))) : q == 0 ? e.x : q == 1 ? e.y : q == 2 ? e.z : q == 3 ? m.x : q == 4 ? m.y : m.z;
      W[i] = sg > 0 ? J : -J;
    }
    if (other >= 0) for (int i = 0; i < t->n; i++) { const int q = t->dof[i]; const real g = W[i]; for (int u = UP[q]; u >= 0; u = UP[u]) W[at[u]] -= k->M[q][u] * g; }
    else for (int i = 0; i < t->n; i++) { const real *L = k->M[t->dof[i]], g = W[i]; for (int u = i + 1; u < t->n; u++) W[u] -= L[t->dof[u]] * g; }
    for (int i = 0; i < t->n; i++) W[i] *= k->iroot[t->dof[i]];
    if (other == -2) { const float im = 1 / __builtin_sqrtf(BALL_KG), ii = 1 / __builtin_sqrtf(BALL_I); vec g = cross(sub(c, s->ball), e); real *b = t->ball[j]; b[0] = -e.x * im; b[1] = -e.y * im; b[2] = -e.z * im; b[3] = -g.x * ii; b[4] = -g.y * ii; b[5] = -g.z * ii; }
    t->want[j] = -B * dot(e, v) - (j ? R1(0) : K * imp * gap);
  }
  return t;
}
FN real seen(const Touch *t, const real *y, const real *yb, int j, const int n) {
  real a = R1(0);
  for (int i = 0; i < n; i++) a += t->W[j][i] * y[i];
  if (t->other == -2) for (int i = 0; i < 6; i++) a += t->ball[j][i] * yb[i];
  return a;
}
FN void give(const Touch *t, real *y, real *yb, int j, real f, const int n) {
  for (int i = 0; i < n; i++) y[i] += t->W[j][i] * f;
  if (t->other == -2) for (int i = 0; i < 6; i++) yb[i] += t->ball[j][i] * f;
}
FN real both(const Touch *t, int a, int b) {
  real x = R1(0);
  for (int i = 0; i < t->n; i++) x += t->W[a][i] * t->W[b][i];
  if (t->other == -2) for (int i = 0; i < 6; i++) x += t->ball[a][i] * t->ball[b][i];
  return x;
}
/** One touch finds its own best answer to what the others do: two rounds over the edges of its friction pyramid. */
FN void settle(const Touch *t, real *f, real *y, real *yb, const int n) {
  if (t->rows == 1) {
    real g = t->on * most(f[0] - (seen(t, y, yb, 0, n) - t->want[0] + t->R * f[0]) * t->inv[0], R1(0));
    give(t, y, yb, 0, g - f[0], n);
    f[0] = g;
    return;
  }
  const real *A = t->A, mu = t->mu;
  real u = seen(t, y, yb, 0, n) - t->want[0], v = seen(t, y, yb, 1, n) - t->want[1], w = seen(t, y, yb, 2, n) - t->want[2], dn = R1(0), dv = R1(0), dw = R1(0);
#define EDGE(e, m, z, dz, Az, vz, wz) { \
    real g = t->on * most(f[e] - (u + (m) * z + t->R * f[e]) * t->inv[e], R1(0)), x = g - f[e], h = (m) * x; \
    f[e] = g; dn += x; dz += h; u += x * A[0] + h * Az; v += x * A[3] + h * vz; w += x * A[4] + h * wz; }
  for (int l = 0; l < 2; l++) {
    EDGE(0, mu, v, dv, A[3], A[1], A[5]) EDGE(1, -mu, v, dv, A[3], A[1], A[5])
    EDGE(2, mu, w, dw, A[4], A[5], A[2]) EDGE(3, -mu, w, dw, A[4], A[5], A[2])
  }
#undef EDGE
  give(t, y, yb, 0, dn, n); give(t, y, yb, 1, dv, n); give(t, y, yb, 2, dw, n);
}
/** Nearest points of two segments. */
FN void nearest(vec a0, vec a1, vec b0, vec b1, vec *p, vec *q) {
  vec u = sub(a1, a0), v = sub(b1, b0), w = sub(a0, b0);
  real a = dot(u, u) + 1e-9f, b = dot(u, v), c = dot(v, v) + 1e-9f, d = dot(u, w), e = dot(v, w), D = a * c - b * b;
  real x = within(sel(D > 1e-9f, (b * e - c * d) / most(D, R1(1e-9f)), R1(0.5f)), R1(0), R1(1));
  real y = within((b * x + e) / c, R1(0), R1(1));
  x = within((b * y - d) / a, R1(0), R1(1));
  *p = more(a0, u, x); *q = more(b0, v, y);
}

/** One step of the world: motors, gravity, contacts, motion. */
static void step(Sim *s, const one h) {
  static __thread Work work;
  Work *k = &work;
  static __thread real keep[NV][NV];
  real bias[NV], force[NV], damp[NJ];
  const float dmax = 0.95f;
  look(s);
  weigh(s, k->M, bias);
  for (int i = 0; i < NV; i++) for (int j = i; j >= 0; j = UP[j]) keep[i][j] = k->M[i][j];
  factor(k->M);
  for (int i = 0; i < NV; i++) k->iroot[i] = 1 / root(k->M[i][i]);

  // Motors: springs with a damper that pull towards `aim`, as strong as the real ones.
  force[0] = s->shove.x - bias[0]; force[1] = s->shove.y - bias[1]; force[2] = s->shove.z - bias[2]; force[3] = -bias[3]; force[4] = -bias[4]; force[5] = -bias[5];
  for (int i = 0; i < NJ; i++) {
    real t = KP[i] * (s->aim[i] - s->q[i]) - KD[i] * s->dq[i];
    damp[i] = sel(size(t) < MUSCLE(i), R1(KD[i] * h), R1(0));
    s->torque[i] = within(t, R1(-MUSCLE(i)), R1(MUSCLE(i)));
    force[i + 6] = s->torque[i] - bias[i + 6];
  }
#define DO(from, to, waist) inwards(k->M, force, from, to, waist);
  CHAINS(DO)
#undef DO
  for (int i = 0; i < NV; i++) k->y[i] = force[i] * k->iroot[i];
  // Ball: gravity, drag, lift from spin.
  const float rm = __builtin_sqrtf(BALL_KG);
  vec air = add(mul(s->ballv, -DRAG * AIR * length(s->ballv)), mul(cross(s->ballw, s->ballv), R1(LIFT * AIR)));
  k->yb[0] = air.x * rm; k->yb[1] = air.y * rm; k->yb[2] = (air.z - PULL) * rm; k->yb[3] = k->yb[4] = k->yb[5] = R1(0);

  // Who touches whom.
  k->n = 0;
  const float Kf = 1 / (dmax * dmax * 0.02f * 0.02f), Bf = 2 / (dmax * 0.02f), Ks = 1 / (dmax * dmax * 0.01f * 0.01f), Bs = 2 / (dmax * 0.01f), Kb = 60000 / (dmax * dmax), Bb = 66 / dmax, Bo = 46 / dmax;
  const vec z = V(R1(0), R1(0), R1(1));
  int id = 0;
  for (int i = 0; i < SOLES; i++, id++) {
    vec c = place(s, SOLE_LINK[i], SOLE[i]);
    real gap = c.z - SOLE_R;
    if (any(gap < 0)) press(s, k, id, SOLE_LINK[i], -1, V(c.x, c.y, gap * 0.5f), z, 0, gap, FLOOR_GRIP, Kf, Bf, 3);
  }
  vec a[SHAPES], b[SHAPES];
  for (int i = 0; i < SHAPES; i++, id++) {
    const int l = SHAPE_LINK[i];
    a[i] = place(s, l, SHAPE_A[i]); b[i] = place(s, l, SHAPE_B[i]);
    if (i == G_LEFT_FOOT || i == G_RIGHT_FOOT) continue;
    const int round = SHAPE_A[i][0] == SHAPE_B[i][0] && SHAPE_A[i][2] == SHAPE_B[i][2]; // a sphere, not a capsule
    const vec limb = sub(b[i], a[i]);
    for (int e = 0; e < 2 - round; e++) {
      vec c = e ? b[i] : a[i];
      real gap = c.z - SHAPE_R[i];
      if (any(gap < 0) && k->n < ROWS) press(s, k, id + e * (TOUCHES - 1 - SHAPES - SOLES), l, -1, V(c.x, c.y, gap * 0.5f), z, round ? 0 : &limb, gap, FLOOR_GRIP, Kf, Bf, 3);
    }
  }
  for (int i = 0; i < SHAPES; i++, id++) {
    vec u = sub(b[i], a[i]), w = sub(s->ball, a[i]);
    real x = within(dot(u, w) / (dot(u, u) + 1e-12f), R1(0), R1(1));
    vec c = more(a[i], u, x), n = sub(c, s->ball);
    real d = length(n) + 1e-12f, gap = d - (SHAPE_R[i] + BALL_R);
    if (!any(gap < 0) || k->n >= ROWS) continue;
    n = mul(n, 1 / d);
    press(s, k, id, SHAPE_LINK[i], -2, more(s->ball, n, BALL_R + 0.5f * gap), n, 0, gap, HOLD, Kb, Bb, 3);
  }
  for (int i = 0; i < PAIRS; i++, id++) {
    const int g = PAIR[i][0], o = PAIR[i][1];
    vec c, e, n;
    nearest(a[g], b[g], a[o], b[o], &c, &e);
    n = sub(e, c);
    real d = length(n) + 1e-9f, gap = d - (SHAPE_R[g] + SHAPE_R[o]);
    if (!any(gap < 0) || k->n >= ROWS) continue;
    n = mul(n, 1 / d);
    press(s, k, id, SHAPE_LINK[o], SHAPE_LINK[g], more(c, n, SHAPE_R[g] + 0.5f * gap), n, 0, gap, 0, Ks, Bs, 1);
  }
  for (int i = 0; i < NJ; i++, id++) { // joints at their stops
    real lo = s->q[i] - LO[i], hi = HI[i] - s->q[i], gap = least(lo, hi), sg = sel(lo < hi, R1(1), R1(-1));
    if (!any(gap < 0) || k->n >= ROWS) continue;
    Touch *t = &k->t[k->n++];
    t->id = id; t->link = -3 - i; t->other = -1; t->rows = 1; t->n = 0; t->on = sel(gap < 0, R1(1), R1(0));
    for (int j = i + 6; j >= 0; j = UP[j]) { t->W[0][t->n] = R1(0); t->dof[t->n++] = j; }
    t->W[0][0] = sg;
    for (int a = 0; a < t->n; a++) { const real *L = k->M[t->dof[a]], g = t->W[0][a]; for (int u = a + 1; u < t->n; u++) t->W[0][u] -= L[t->dof[u]] * g; }
    for (int a = 0; a < t->n; a++) t->W[0][a] *= k->iroot[t->dof[a]];
    real x = least(size(gap) * 1000, R1(1)), y = sel(x < 0.5f, 2 * x * x, 1 - 2 * (1 - x) * (1 - x)), imp = 0.9f + 0.05f * y;
    t->R = (1 - imp) / imp * JOINT_WEIGHT[i];
    t->want[0] = -Bf * sg * s->dq[i] - Kf * imp * gap;
  }
  real low = s->ball.z - BALL_R;
  if (any(low < 0) && k->n < ROWS) press(s, k, id, -1, -2, V(s->ball.x, s->ball.y, low * 0.5f), mul(z, R1(-1)), 0, low, SKID, Kb, Bo, 3);

  // Everything pushes until nothing sinks in: Gauss-Seidel over the edges of the friction pyramids. Touches on the
  // same link feel the same dofs, so they work on one local copy.
  for (int i = 0; i < k->n; i++) {
    Touch *t = &k->t[i];
    real *f = s->f[t->id];
    for (int e = 0; e < 4; e++) f[e] *= t->on;
    t->A[0] = both(t, 0, 0);
    real y[NV], g[3] = {f[0]};
    if (t->rows == 3) {
      t->A[1] = both(t, 1, 1); t->A[2] = both(t, 2, 2); t->A[3] = both(t, 0, 1); t->A[4] = both(t, 0, 2); t->A[5] = both(t, 1, 2);
      for (int e = 0; e < 4; e++) { const int j = 1 + e / 2; const real m = e & 1 ? -t->mu : t->mu; t->inv[e] = 1 / (t->A[0] + m * m * t->A[j] + 2 * m * t->A[2 + j] + t->R); }
      g[0] = f[0] + f[1] + f[2] + f[3]; g[1] = t->mu * (f[0] - f[1]); g[2] = t->mu * (f[2] - f[3]);
    } else t->inv[0] = 1 / (t->A[0] + t->R);
    for (int d = 0; d < t->n; d++) y[d] = k->y[t->dof[d]];
    for (int j = 0; j < t->rows; j++) give(t, y, k->yb, j, g[j], t->n);
    for (int d = 0; d < t->n; d++) k->y[t->dof[d]] = y[d];
  }
  for (int n = 0; n < SWEEPS; n++) for (int i = 0; i < k->n;) {
    const Touch *t = &k->t[i];
    real y[NV];
    for (int d = 0; d < t->n; d++) y[d] = k->y[t->dof[d]];
    do {
      if (t->n == 12 && t->other == -1) settle(t, s->f[t->id], y, k->yb, 12); // a sole
      else settle(t, s->f[t->id], y, k->yb, t->n);
      t++; i++;
    } while (i < k->n && t->link == t[-1].link && t->other < 0 && t[-1].other < 0);
    t--;
    for (int d = 0; d < t->n; d++) k->y[t->dof[d]] = y[d];
  }
  // Contacts that ended start from zero next time.
  int live[TOUCHES] = {0};
  for (int i = 0; i < k->n; i++) live[k->t[i].id] = 1;
  for (int i = 0; i < TOUCHES; i++) if (!live[i]) for (int e = 0; e < 4; e++) s->f[i][e] = R1(0);

  // Total force, then the step with the motors' damping taken from the end of the step.
  for (int i = 0; i < NV; i++) k->y[i] = k->y[i] / k->iroot[i];
  for (int i = 0; i < NV; i++) { real g = k->y[i]; force[i] = g; for (int u = UP[i]; u >= 0; u = UP[u]) force[u] += k->M[i][u] * g; }
  for (int i = 0; i < NJ; i++) keep[i + 6][i + 6] += damp[i];
  factor(keep);
#define DO(from, to, waist) inwards(keep, force, from, to, waist);
  CHAINS(DO)
#undef DO
  for (int i = 0; i < NV; i++) force[i] /= keep[i][i];
  outwards(keep, force, 0, 6, 0); outwards(keep, force, 6, 12, 0); outwards(keep, force, 12, 18, 0); outwards(keep, force, 18, 21, 0); outwards(keep, force, 21, 28, 1); outwards(keep, force, 28, 35, 1);
  s->vel = more(s->vel, V(force[0], force[1], force[2]), R1(h)); s->spin = more(s->spin, V(force[3], force[4], force[5]), R1(h));
  s->pos = more(s->pos, s->vel, R1(h)); spun(s->rot, s->spin, h);
  for (int i = 0; i < NJ; i++) { s->dq[i] += h * force[i + 6]; s->q[i] += h * s->dq[i]; }
  const float ri = __builtin_sqrtf(BALL_I);
  s->ballv = more(s->ballv, V(k->yb[0], k->yb[1], k->yb[2]), R1(h / rm)); s->ballw = more(s->ballw, V(k->yb[3], k->yb[4], k->yb[5]), R1(h / ri));
  s->ball = more(s->ball, s->ballv, R1(h));
}

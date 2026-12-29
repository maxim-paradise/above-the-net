// A second opinion. Coach, network and referee stay the same, but MuJoCo moves the robot and the ball, so nobody has
// to trust the simulator the robots have learned in.
//
//   python lab/second.py <book> <checkpoint> [threads]     # finds MuJoCo, compiles this file and runs it
#include <pthread.h>
#include <stdatomic.h>
#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <mujoco/mujoco.h>
#include "task.h"
#include "net.h"

static mjModel *M;
static Book book;
static float *W, middle[OBS], scale[OBS];
static int part_of[256], sole_of[256], ball_geom, ball_body;
static atomic_int next_one;
static pthread_mutex_t lock = PTHREAD_MUTEX_INITIALIZER;
static int tally[KINDS][4], falls; static double off[KINDS];

/** The robot's state from the lab to MuJoCo, which counts spin in the body's own axes. */
static void hand_over(const Env *e, mjData *d) {
  const Sim *s = &e->s;
  const mat R = matrix(s->rot);
  const vec w = unturn(&R, s->spin);
  const double q[7] = {s->pos.x, s->pos.y, s->pos.z, s->rot[0], s->rot[1], s->rot[2], s->rot[3]}, v[6] = {s->vel.x, s->vel.y, s->vel.z, w.x, w.y, w.z};
  memcpy(d->qpos, q, sizeof q); memcpy(d->qvel, v, sizeof v);
  for (int i = 0; i < NJ; i++) { d->qpos[7 + i] = s->q[i]; d->qvel[6 + i] = s->dq[i]; }
}
static void hand_ball(const Env *e, mjData *d) {
  const Sim *s = &e->s;
  const double q[7] = {s->ball.x, s->ball.y, s->ball.z, 1, 0, 0, 0}, v[6] = {s->ballv.x, s->ballv.y, s->ballv.z, s->ballw.x, s->ballw.y, s->ballw.z};
  memcpy(d->qpos + 7 + NJ, q, sizeof q); memcpy(d->qvel + 6 + NJ, v, sizeof v);
}
static void spin_of_ball(const mjData *d, double *w) { double R[9]; mju_quat2Mat(R, d->qpos + 10 + NJ); mju_mulMatVec3(w, R, d->qvel + 9 + NJ); }
static void take(Env *e, const mjData *d) {
  Sim *s = &e->s;
  const double *q = d->qpos, *v = d->qvel;
  s->pos = V(q[0], q[1], q[2]); for (int i = 0; i < 4; i++) s->rot[i] = q[3 + i];
  const mat R = matrix(s->rot);
  s->vel = V(v[0], v[1], v[2]); s->spin = turn(&R, V(v[3], v[4], v[5]));
  for (int i = 0; i < NJ; i++) { s->q[i] = q[7 + i]; s->dq[i] = v[6 + i]; }
  q += 7 + NJ; v += 6 + NJ;
  double w[3]; spin_of_ball(d, w);
  s->ball = V(q[0], q[1], q[2]); s->ballv = V(v[0], v[1], v[2]); s->ballw = V(w[0], w[1], w[2]);
}
/** One step of 2.5 ms. MuJoCo knows nothing about our drag and lift, so hand them over as a force. */
static void push_on(Env *e, mjData *d) {
  const double *v = d->qvel + 6 + NJ; double w[3], side[3], f[6]; spin_of_ball(d, w); mju_cross(side, w, v);
  const double l = mju_norm3(v), m = M->body_mass[ball_body];
  for (int i = 0; i < 3; i++) d->xfrc_applied[6 * ball_body + i] = m * (LIFT * side[i] - DRAG * l * v[i]);
  mj_step(M, d);
  for (int i = 0; i < TOUCHES; i++) for (int k = 0; k < 4; k++) e->s.f[i][k] = 0;
  for (int c = 0; c < d->ncon; c++) {
    const int a = d->contact[c].geom[0], b = d->contact[c].geom[1], other = a == ball_geom ? b : a;
    mj_contactForce(M, d, c, f);
    if (a == ball_geom || b == ball_geom) { if (part_of[other] >= 0) e->hit[part_of[other]] += f[0]; }
    else { const int foot = sole_of[a] >= 0 ? sole_of[a] : sole_of[b]; if (foot >= 0) e->s.f[foot][0] += f[0]; }
  }
}
static void *examine(void *arg) {
  Env *e; posix_memalign((void **)&e, 128, sizeof *e);
  mjData *d = mj_makeData(M);
  float *o = malloc(4 * OBS), *x = malloc(4 * OBS), *h[LAYERS];
  for (int l = 0; l < LAYERS; l++) h[l] = malloc(4 * H1);
  for (int s; (s = atomic_fetch_add(&next_one, 1)) < book.n;) {
    memset(e, 0, sizeof *e); e->rng[0] = 1 + s;
    enroll(e, &book, 0, s, 0, 0);
    mj_resetData(M, d); hand_over(e, d); hand_ball(e, d);
    int fell = 0;
    while (!e->late[0] && !fell) {
      feel(e, &book, o);
      for (int i = 0; i < OBS; i++) { const float v = (o[i] - middle[i]) * scale[i]; x[i] = v < -6 ? -6 : v > 6 ? 6 : v; }
      think(W, OBS, ACT, 1, x, h);
      obey(e, &book, h[LAYERS - 1]);
      for (int j = 0; j < NJ; j++) d->ctrl[j] = e->s.aim[j];
      hand_ball(e, d);
      for (int k = 0; k < 8; k++) push_on(e, d);
      take(e, d);
      judge(e, &book);
      fell = e->done[0];
    }
    // A ball that finds the robot on the floor counts as well: not touched.
    pthread_mutex_lock(&lock);
    falls += fell;
    for (int k = 0; k < KINDS; k++) { for (int i = 0; i < 4; i++) tally[k][i] += e->tally[k][i][0]; off[k] += e->sum[k][0]; }
    if (fell) for (int i = 0; i < book.events; i++) { const float *v = event(&book, s, i); if (v[0] < 0) break; if (i >= e->ev[0] || (i == e->ev[0] - 1 && !e->judged[0])) { tally[(int)v[0]][0]++; off[(int)v[0]] += 5; } }
    pthread_mutex_unlock(&lock);
  }
  return arg;
}
int main(int n, char **a) { // <book> <checkpoint> <g1.xml> <threads>
  char error[500];
  if (!(M = mj_loadXML(a[3], 0, error, sizeof error))) { fprintf(stderr, "%s\n", error); return 1; }
  int f = open(a[1], O_RDONLY); struct stat st; fstat(f, &st);
  const int *p = mmap(0, st.st_size, PROT_READ, MAP_PRIVATE, f, 0);
  book = (Book){p[0], p[1], p[2], (const int16_t *)(p + 4), (const float *)((const int16_t *)(p + 4) + (long)p[0] * p[1] * 36)};
  if (p[3] == TURN) book.turn = (const int16_t *)(book.e + (long)p[0] * p[2] * EVENT);
  book.fly = flights(&book);
  FILE *g = fopen(a[2], "rb");
  W = malloc(4 * WEIGHTS(OBS, ACT));
  fseek(g, 32 + 24 + 32 + 8 + 16 * OBS, 0); // see `save` in train.c
  if (fread(middle, 4, OBS, g) + fread(scale, 4, OBS, g) + fread(W, 4, WEIGHTS(OBS, ACT), g) != 2 * OBS + WEIGHTS(OBS, ACT)) return 1;
  static const char *NAMES[SHAPES] = {"pelvis", "left_hip", "left_thigh", "left_shin", "left_foot", "right_hip", "right_thigh", "right_shin", "right_foot", "torso", "head", "left_arm", "left_elbow", "left_wrist", "left_hand", "right_arm", "right_elbow", "right_wrist", "right_hand"};
  for (int i = 0; i < 256; i++) part_of[i] = sole_of[i] = -1;
  for (int i = 0; i < SHAPES; i++) { const int k = mj_name2id(M, mjOBJ_GEOM, NAMES[i]); if (k < 0) return 2; part_of[k] = i; }
  for (int i = 0; i < SOLES; i++) { char t[16]; snprintf(t, 16, "%s_sole%d", i < 4 ? "left" : "right", i % 4); const int k = mj_name2id(M, mjOBJ_GEOM, t); if (k < 0) return 2; sole_of[k] = i; }
  ball_geom = mj_name2id(M, mjOBJ_GEOM, "ball"); ball_body = mj_name2id(M, mjOBJ_BODY, "ball");
  const int threads = n > 4 ? atoi(a[4]) : 4;
  pthread_t t[64];
  for (int i = 0; i < threads; i++) pthread_create(&t[i], 0, examine, 0);
  for (int i = 0; i < threads; i++) pthread_join(t[i], 0);
  printf("MuJoCo %s, %d sessions, %d falls\n", mj_versionString(), book.n, falls);
  static const char *KIND_NAME[KINDS] = {"pass", "set", "spike", "serve"};
  for (int k = 0; k < KINDS; k++) if (tally[k][0]) { const double c = tally[k][0]; printf("%-6s %5d balls  touched %5.1f%%  clean %5.1f%%  on target %5d = %5.1f%%  miss %.2f m\n", KIND_NAME[k], tally[k][0], 100 * tally[k][1] / c, 100 * tally[k][2] / c, tally[k][3], 100 * tally[k][3] / c, off[k] / c); }
  return 0;
}

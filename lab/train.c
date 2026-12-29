// Reinforcement learning on a laptop: PPO in one file. Thousands of robots practise at once, eight in every SIMD
// register, and learn from what the coach's sessions (lab/coach.mjs) praise them for.
//
//   cc -O3 -ffast-math -mcpu=native -DWIDE=8 -DSWEEPS=12 -DACCELERATE_NEW_LAPACK -o train lab/train.c -framework Accelerate
//   ./train book=sessions.bin out=run threads=8 robots=2048 iterations=5000
//   ./train book=held-out.bin from=run/last.bin exam=1        # no noise, every session once from its beginning
#include <pthread.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <fcntl.h>
#include <time.h>
#include <unistd.h>
#include "task.h"
#include "net.h"

// ---------------------------------------------------------------- settings: name=value on the command line
static struct { const char *book, *out, *from; double threads, robots, horizon, iterations, epochs, batches, gamma, lambda, clip, kl, rate, entropy, sigma, floor, seed, exam, save, push, fresh; } P =
  {"", "", "", 8, 2048, 24, 1000, 3, 4, 0.99, 0.95, 0.2, 0.012, 1e-3, 0.004, 0.5, 0.12, 1, 0, 100, 0, 0};
static void settings(int n, char **a) {
#define TEXT(k) if (!strncmp(a[i], #k "=", sizeof #k)) { P.k = a[i] + sizeof #k; continue; }
#define NUMBER(k) if (!strncmp(a[i], #k "=", sizeof #k)) { P.k = atof(a[i] + sizeof #k); continue; }
  for (int i = 1; i < n; i++) {
    TEXT(book) TEXT(out) TEXT(from) NUMBER(threads) NUMBER(robots) NUMBER(horizon) NUMBER(iterations) NUMBER(epochs) NUMBER(batches) NUMBER(gamma) NUMBER(lambda)
    NUMBER(clip) NUMBER(kl) NUMBER(rate) NUMBER(entropy) NUMBER(sigma) NUMBER(floor) NUMBER(seed) NUMBER(exam) NUMBER(save) NUMBER(push) NUMBER(fresh)
    fprintf(stderr, "what is %s?\n", a[i]); exit(1);
  }
}
static double clock_s(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + t.tv_nsec * 1e-9; }
static void *room(size_t bytes) { void *p; if (posix_memalign(&p, 128, bytes)) exit(1); memset(p, 0, bytes); return p; }

// ---------------------------------------------------------------- hands: each takes the next job when it is free
enum { MAX_THREADS = 64 };
static struct { pthread_mutex_t lock; pthread_cond_t go, done; int round, busy, count; void (*job)(int, int); atomic_int next; } pool = {PTHREAD_MUTEX_INITIALIZER, PTHREAD_COND_INITIALIZER, PTHREAD_COND_INITIALIZER};
static void drain(int me) { for (int i; (i = atomic_fetch_add(&pool.next, 1)) < pool.count;) pool.job(i, me); }
static void *hand(void *arg) {
  for (int seen = 0;;) {
    pthread_mutex_lock(&pool.lock);
    while (pool.round == seen) pthread_cond_wait(&pool.go, &pool.lock);
    seen = pool.round;
    pthread_mutex_unlock(&pool.lock);
    drain((int)(intptr_t)arg);
    pthread_mutex_lock(&pool.lock);
    if (--pool.busy == 0) pthread_cond_signal(&pool.done);
    pthread_mutex_unlock(&pool.lock);
  }
  return 0;
}
static void parallel(int count, void (*job)(int, int)) {
  pthread_mutex_lock(&pool.lock);
  pool.job = job; pool.count = count; atomic_store(&pool.next, 0); pool.busy = (int)P.threads - 1; pool.round++;
  pthread_cond_broadcast(&pool.go);
  pthread_mutex_unlock(&pool.lock);
  drain(0);
  pthread_mutex_lock(&pool.lock);
  while (pool.busy) pthread_cond_wait(&pool.done, &pool.lock);
  pthread_mutex_unlock(&pool.lock);
}

// ---------------------------------------------------------------- everything there is
enum { WA = WEIGHTS(OBS, ACT), WC = WEIGHTS(OBS, 1), W = WA + WC + ACT, CHUNK = 512, PACK = 8 }; // actor, critic, log sigma
static float *w, *g[MAX_THREADS], *m1, *m2;           // weights, gradients, Adam
static struct { double n, mean[OBS], var[OBS]; float m[OBS], k[OBS]; } eye; // how observations are scaled
static Book book;
static int N, T, G;                                   // robots, horizon, groups
static Env *env;
static float *obs, *act, *mean, *logp, *val, *rew, *adv, *ret; // [T][N]..., val has one row more
static uint8_t *stop;                                 // 1: fell, 2: out of time
static float old_sigma[ACT];
static int t_now, *order;
static double lr;
static long total;
static struct { int n, *session, *start, *hit; } pile[KINDS]; // where the balls of each kind are
static double weight[KINDS] = {1, 1, 1, 1};

static void scaled(const float *x, float *y, int n) {
  for (int i = 0; i < n; i++) for (int j = 0; j < OBS; j++) { const float v = (x[i * OBS + j] - eye.m[j]) * eye.k[j]; y[i * OBS + j] = v < -6 ? -6 : v > 6 ? 6 : v; }
}
static void focus(void) { for (int j = 0; j < OBS; j++) { eye.m[j] = eye.mean[j]; eye.k[j] = 1 / sqrt(eye.var[j] + 1e-3); } }
static double part[MAX_THREADS][2][OBS];
static void squint(int c, int me) {
  const int n = T * N, a = (long)n * c / 64, b = (long)n * (c + 1) / 64;
  for (int i = a; i < b; i++) for (int j = 0; j < OBS; j++) { const double v = obs[(long)i * OBS + j]; part[me][0][j] += v; part[me][1][j] += v * v; }
}
static void adjust(void) {
  if (eye.n > 4e8) return;
  memset(part, 0, sizeof part);
  parallel(64, squint);
  const double n = (double)T * N;
  for (int j = 0; j < OBS; j++) {
    double a = 0, b = 0;
    for (int i = 0; i < MAX_THREADS; i++) { a += part[i][0][j]; b += part[i][1][j]; }
    a /= n; b = b / n - a * a;
    const double d = a - eye.mean[j], s = eye.n + n;
    eye.var[j] = (eye.var[j] * eye.n + b * n + d * d * eye.n * n / s) / s;
    eye.mean[j] += d * n / s;
  }
  eye.n += n;
  focus();
}
FN float bell_draw(uint64_t *s) { // a normal random number
  const float u = chance(s) + 3e-8f, v = chance(s);
  return sqrtf(-2 * logf(u)) * cosf(6.2831853f * v);
}

/** Where a robot starts: mostly shortly before or during a ball, more often one of the kind that goes wrong. */
static void begin(Env *e, int l) {
  uint64_t *r = &e->rng[l];
  if (chance(r) < 0.7f) {
    float s = 0, x;
    for (int k = 0; k < KINDS; k++) s += pile[k].n ? weight[k] : 0;
    x = chance(r) * s;
    int k = 0;
    for (; k < KINDS - 1; k++) { x -= pile[k].n ? weight[k] : 0; if (x < 0) break; }
    if (pile[k].n) {
      const int i = dice(r) % pile[k].n, a = pile[k].start[i] - 6, b = pile[k].hit[i] - 3;
      const int f = a + (int)(chance(r) * (b - a + 1));
      enroll(e, &book, l, pile[k].session[i], f < 0 ? 0 : f, 1);
      return;
    }
  }
  enroll(e, &book, l, dice(r) % book.n, (int)(chance(r) * (book.frames - 60)), 1);
}

// ---------------------------------------------------------------- practice
static int groups_per_pack, packs;
static void decide(int c, int me) { // feel, think, choose
  static __thread float *x, *h[LAYERS], *o;
  const int n = groups_per_pack * LANES;
  if (!x) { x = room(4 * n * OBS); for (int l = 0; l < LAYERS; l++) h[l] = room(4 * n * H1); }
  const int first = c * n;
  o = obs + ((long)t_now * N + first) * OBS;
  if (t_now < T) for (int i = 0; i < groups_per_pack; i++) feel(&env[c * groups_per_pack + i], &book, o + i * LANES * OBS);
  else { static __thread float *last; if (!last) last = room(4 * n * OBS); o = last; for (int i = 0; i < groups_per_pack; i++) feel(&env[c * groups_per_pack + i], &book, o + i * LANES * OBS); }
  scaled(o, x, n);
  think(w + WA, OBS, 1, n, x, h);
  memcpy(val + (long)t_now * N + first, h[LAYERS - 1], 4 * n);
  if (t_now == T) return;
  think(w, OBS, ACT, n, x, h);
  float *mu = mean + ((long)t_now * N + first) * ACT, *a = act + ((long)t_now * N + first) * ACT;
  memcpy(mu, h[LAYERS - 1], 4 * n * ACT);
  for (int i = 0; i < n; i++) {
    uint64_t *r = &env[(first + i) / LANES].rng[(first + i) % LANES];
    float lp = 0;
    for (int j = 0; j < ACT; j++) {
      const float z = P.exam ? 0 : bell_draw(r), s = w[WA + WC + j];
      a[i * ACT + j] = mu[i * ACT + j] + z * expf(s);
      lp -= 0.5f * z * z + s;
    }
    logp[(long)t_now * N + first + i] = lp;
  }
  (void)me;
}
static struct { double reward, part[12], length; long ended, fell, ticks; int ball[KINDS][4]; double miss[KINDS]; } note[MAX_THREADS];
static void practise(int c, int me) {
  Env *e = &env[c];
  const long row = (long)t_now * N + c * LANES;
  if (P.push > 0) for (int l = 0; l < LANES; l++) { // now and then somebody bumps into it
    uint64_t *r = &e->rng[l];
    if (chance(r) < 0.006f) { const float a = spread(r, M_PI), f = chance(r) * P.push; AT(e->s.shove.x, l) = f * cosf(a); AT(e->s.shove.y, l) = f * sinf(a); AT(e->s.shove.z, l) = spread(r, 0.3f) * f; }
    else if (chance(r) < 0.12f) AT(e->s.shove.x, l) = AT(e->s.shove.y, l) = AT(e->s.shove.z, l) = 0;
  }
  tick(e, &book, act + row * ACT);
  for (int l = 0; l < LANES; l++) {
    // Every second time the lesson ends soon after the ball, so that there are more balls and fewer walks home.
    if (e->judged[l] && e->held[l] && !e->done[l] && e->age[l] > 30 && chance(&e->rng[l]) < 0.03f) e->late[l] = 1;
    float r = e->reward[l];
    note[me].reward += r; note[me].ticks++;
    for (int i = 0; i < 12; i++) note[me].part[i] += e->part[i][l];
    if (e->late[l]) r += P.gamma * val[row + l];
    rew[row + l] = r; stop[row + l] = e->done[l] ? 1 : e->late[l] ? 2 : 0;
    if (e->done[l] || e->late[l]) { note[me].ended++; note[me].fell += e->done[l]; note[me].length += e->age[l]; begin(e, l); }
  }
}
static void gather_notes(void) { // balls of all groups
  for (int c = 0; c < G; c++) for (int k = 0; k < KINDS; k++) for (int l = 0; l < LANES; l++) {
    for (int i = 0; i < 4; i++) { note[0].ball[k][i] += env[c].tally[k][i][l]; env[c].tally[k][i][l] = 0; }
    note[0].miss[k] += env[c].sum[k][l]; env[c].sum[k][l] = 0;
  }
}

// ---------------------------------------------------------------- learning
static struct { double kl, value, entropy, clipped; long n; } lesson[MAX_THREADS];
static int batch_at, batch_n;
static float adv_mean, adv_scale;
/** Forward, loss and back again for one chunk of samples. Gradients add up in g[me]. */
static void study(int c, int me) {
  static __thread float *x, *ha[LAYERS], *hc[LAYERS], *d[2];
  if (!x) { x = room(4 * CHUNK * OBS); for (int l = 0; l < LAYERS; l++) { ha[l] = room(4 * CHUNK * H1); hc[l] = room(4 * CHUNK * H1); } d[0] = room(4 * CHUNK * H1); d[1] = room(4 * CHUNK * H1); }
  const int from = c * CHUNK, n = batch_n - from < CHUNK ? batch_n - from : CHUNK;
  const int *id = order + batch_at + from;
  for (int i = 0; i < n; i++) scaled(obs + (long)id[i] * OBS, x + i * OBS, 1);
  think(w, OBS, ACT, n, x, ha);
  think(w + WA, OBS, 1, n, x, hc);
  const float *ls = w + WA + WC, scale = 1.f / batch_n;
  float s[ACT], is2[ACT], o2[ACT], gs[ACT] = {0};
  for (int j = 0; j < ACT; j++) { s[j] = expf(ls[j]); is2[j] = 1 / (s[j] * s[j]); o2[j] = old_sigma[j] * old_sigma[j]; }
  float *da = d[0];
  double kl = 0, clipped = 0, vloss = 0;
  float klc = 0;
  for (int j = 0; j < ACT; j++) klc += ls[j] - logf(old_sigma[j]) - 0.5f;
  for (int i = 0; i < n; i++) {
    const float *a = act + (long)id[i] * ACT, *m0 = mean + (long)id[i] * ACT, *m = ha[LAYERS - 1] + i * ACT;
    float lp = 0, k = klc;
    for (int j = 0; j < ACT; j++) { const float z = a[j] - m[j], q = m[j] - m0[j]; lp -= 0.5f * z * z * is2[j] + ls[j]; k += 0.5f * (o2[j] + q * q) * is2[j]; }
    kl += k;
    const float A = (adv[id[i]] - adv_mean) * adv_scale, ratio = expf(fminf(lp - logp[id[i]], 10));
    const int flat = (A > 0 && ratio > 1 + P.clip) || (A < 0 && ratio < 1 - P.clip);
    const float dl = flat ? 0 : -A * ratio * scale; // d loss / d log-probability
    clipped += flat;
    float *o = da + i * ACT;
    for (int j = 0; j < ACT; j++) { const float z = a[j] - m[j]; o[j] = dl * z * is2[j]; gs[j] += dl * (z * z * is2[j] - 1); }
  }
  float *gl = g[me] + WA + WC;
  for (int j = 0; j < ACT; j++) gl[j] += gs[j] - (float)P.entropy * n * scale;
  float *dc = d[1];
  for (int i = 0; i < n; i++) { const float e = hc[LAYERS - 1][i] - ret[id[i]]; vloss += e * e; dc[i] = 0.5f * e * scale; }
  // Back through both networks.
  static __thread float *up; if (!up) up = room(4 * CHUNK * H1);
  for (int net = 0; net < 2; net++) {
    const int out = net ? 1 : ACT;
    const float *wn = w + (net ? WA : 0); float *gn = g[me] + (net ? WA : 0), **h = net ? hc : ha, *dy = d[net], *dx = up;
    for (int l = LAYERS - 1; l >= 0; l--) {
      int r, k; const int at = layer(OBS, out, l, &r, &k);
      if (l < LAYERS - 1) { float *y = h[l]; for (int i = 0; i < n * k; i++) dy[i] *= y[i] > 0 ? 1 : y[i] + 1; }
      cblas_sgemm(CblasRowMajor, CblasTrans, CblasNoTrans, r, k, n, 1, l ? h[l - 1] : x, r, dy, k, 1, gn + at, k);
      float *gb = gn + at + r * k;
      for (int i = 0; i < n; i++) for (int j = 0; j < k; j++) gb[j] += dy[i * k + j];
      if (l) { cblas_sgemm(CblasRowMajor, CblasNoTrans, CblasTrans, n, r, k, 1, dy, k, wn + at, k, 0, dx, r); float *t = dy; dy = dx; dx = t; }
    }
    if (dx != up) { /* the buffers have swapped roles an odd number of times */ up = dx; d[net] = dy; }
  }
  lesson[me].kl += kl; lesson[me].value += vloss; lesson[me].clipped += clipped; lesson[me].n += n;
}
enum { SLICES = 16 };
static double norm2[SLICES];
static float shrink; static long steps;
static void sum_up(int c, int me) {
  const int a = (long)W * c / SLICES, b = (long)W * (c + 1) / SLICES;
  double s = 0;
  for (int k = 1; k < (int)P.threads; k++) for (int i = a; i < b; i++) g[0][i] += g[k][i];
  for (int i = a; i < b; i++) s += g[0][i] * g[0][i];
  norm2[c] = s; (void)me;
}
static void adam(int c, int me) {
  const int a = (long)W * c / SLICES, b = (long)W * (c + 1) / SLICES;
  const float b1 = 0.9f, b2 = 0.999f, k = lr * sqrt(1 - pow(b2, steps)) / (1 - pow(b1, steps));
  for (int i = a; i < b; i++) {
    const float x = g[0][i] * shrink;
    m1[i] = b1 * m1[i] + (1 - b1) * x; m2[i] = b2 * m2[i] + (1 - b2) * x * x;
    w[i] -= k * m1[i] / (sqrtf(m2[i]) + 1e-8f);
  }
  for (int t = 0; t < (int)P.threads; t++) memset(g[t] + a, 0, 4 * (b - a));
  (void)me;
}
static void look_back(int c, int me) { // generalised advantage
  const int a = (long)N * c / 16, b = (long)N * (c + 1) / 16;
  for (int i = a; i < b; i++) {
    float sum = 0;
    for (int t = T - 1; t >= 0; t--) {
      const long k = (long)t * N + i;
      const float go = stop[k] ? 0 : 1, delta = rew[k] + P.gamma * val[k + N] * go - val[k];
      sum = delta + P.gamma * P.lambda * go * sum;
      adv[k] = sum; ret[k] = sum + val[k];
    }
  }
  (void)me;
}

// ---------------------------------------------------------------- files
static void keep(const char *name) {
  char path[1024], tmp[1040];
  snprintf(path, sizeof path, "%s/%s", P.out, name); snprintf(tmp, sizeof tmp, "%s.part", path);
  FILE *f = fopen(tmp, "wb");
  const int head[8] = {0x31544e47, OBS, ACT, H1, H2, H3, 0, 0};
  fwrite(head, 4, 8, f); fwrite(&total, 8, 1, f); fwrite(&steps, 8, 1, f); fwrite(&lr, 8, 1, f); fwrite(weight, 8, KINDS, f);
  fwrite(&eye, sizeof eye, 1, f); fwrite(w, 4, W, f); fwrite(m1, 4, W, f); fwrite(m2, 4, W, f);
  fclose(f); rename(tmp, path);
}
static int resume(const char *path) {
  FILE *f = fopen(path, "rb");
  int head[8];
  if (!f) return 0;
  if (fread(head, 4, 8, f) != 8 || head[1] != OBS || head[2] != ACT || head[3] != H1 || head[4] != H2 || head[5] != H3) { fprintf(stderr, "%s is a different network\n", path); exit(1); }
  size_t ok = fread(&total, 8, 1, f); ok += fread(&steps, 8, 1, f) + fread(&lr, 8, 1, f) + fread(weight, 8, KINDS, f);
  ok += fread(&eye, sizeof eye, 1, f) + fread(w, 4, W, f) + fread(m1, 4, W, f) + fread(m2, 4, W, f);
  fclose(f);
  return ok > 0;
}
static void open_book(const char *path) {
  const int f = open(path, O_RDONLY);
  struct stat s;
  if (f < 0 || fstat(f, &s)) { perror(path); exit(1); }
  const int *p = mmap(0, s.st_size, PROT_READ, MAP_PRIVATE, f, 0);
  book = (Book){p[0], p[1], p[2], (const int16_t *)(p + 4), (const float *)((const int16_t *)(p + 4) + (long)p[0] * p[1] * 36)};
  if (p[3] == TURN) book.turn = (const int16_t *)(book.e + (long)p[0] * p[2] * EVENT);
  book.fly = flights(&book);
  for (int pass = 0; pass < 2; pass++) {
    int n[KINDS] = {0};
    for (int s = 0; s < book.n; s++) for (int i = 0; i < book.events; i++) {
      const float *e = event(&book, s, i);
      if (e[0] < 0) continue;
      const int k = (int)e[0];
      if (pass) { pile[k].session[n[k]] = s; pile[k].start[n[k]] = (int)(e[1] * RATE); pile[k].hit[n[k]] = (int)(e[2] * RATE); }
      n[k]++;
    }
    if (!pass) for (int k = 0; k < KINDS; k++) { pile[k].n = n[k]; pile[k].session = malloc(4 * n[k] + 4); pile[k].start = malloc(4 * n[k] + 4); pile[k].hit = malloc(4 * n[k] + 4); }
  }
}
static const char *NAME[KINDS] = {"pass", "set", "spike", "serve"};

/** Every session once, from its first frame, with the best action and no disturbance. */
static int exam(void) {
  const int all = P.exam > 1 ? (int)P.exam : book.n;
  int next = 0, open_ = 0, falls = 0;
  int *on = room(4 * N);
  for (int i = 0; i < N; i++) { on[i] = next < all; if (on[i]) { enroll(&env[i / LANES], &book, i % LANES, next++, 0, 0); open_++; } else enroll(&env[i / LANES], &book, i % LANES, 0, 0, 0); }
  // Balls that a robot misses because it already lies on the floor count as misses.
  int ball[KINDS][4] = {0}; double miss[KINDS] = {0};
  while (open_) {
    t_now = 0;
    parallel(packs, decide);
    for (int c = 0; c < G; c++) tick(&env[c], &book, act + (long)c * LANES * ACT);
    for (int i = 0; i < N; i++) {
      Env *e = &env[i / LANES]; const int l = i % LANES;
      for (int k = 0; k < KINDS; k++) { for (int q = 0; q < 4; q++) { if (on[i]) ball[k][q] += e->tally[k][q][l]; e->tally[k][q][l] = 0; } if (on[i]) miss[k] += e->sum[k][l]; e->sum[k][l] = 0; }
      if (!e->done[l] && !e->late[l]) continue;
      if (on[i]) {
        falls += e->done[l]; open_--;
        if (e->done[l]) for (int v = 0; v < book.events; v++) { const float *b = event(&book, e->session[l], v); if (b[0] >= 0 && (v >= e->ev[l] || (v == e->ev[l] - 1 && !e->judged[l]))) { ball[(int)b[0]][0]++; miss[(int)b[0]] += 5; } }
      }
      on[i] = next < all;
      enroll(e, &book, l, on[i] ? next++ : 0, 0, 0);
      open_ += on[i];
    }
  }
  printf("%d sessions, %d falls\n", all, falls);
  for (int k = 0; k < KINDS; k++) printf("%-6s %5d balls  touched %5.1f%%  clean %5.1f%%  on target %5d = %5.1f%%  miss %.2f m\n", NAME[k], ball[k][0], 100. * ball[k][1] / ball[k][0], 100. * ball[k][2] / ball[k][0], ball[k][3], 100. * ball[k][3] / ball[k][0], miss[k] / ball[k][0]);
  return 0;
}

int main(int argc, char **argv) {
  settings(argc, argv);
  setvbuf(stdout, 0, _IOLBF, 0);
#if defined(__APPLE__)
  setenv("VECLIB_MAXIMUM_THREADS", "1", 1);
#endif
  open_book(P.book);
  groups_per_pack = PACK; packs = (int)(P.robots / (PACK * LANES)); if (packs < 1) packs = 1; G = packs * PACK; N = G * LANES; T = P.exam ? 1 : P.horizon;
  env = room(sizeof(Env) * G);
  const long rows = (long)T * N;
  obs = room(4 * rows * OBS); act = room(4 * rows * ACT); mean = room(4 * rows * ACT); logp = room(4 * rows); val = room(4 * (rows + N)); rew = room(4 * rows); adv = room(4 * rows); ret = room(4 * rows); stop = room(rows); order = room(4 * rows);
  w = room(4 * W); m1 = room(4 * W); m2 = room(4 * W);
  for (int i = 0; i < (int)P.threads; i++) g[i] = room(4 * W);
  uint64_t r = 0x9E3779B97F4A7C15ULL ^ ((uint64_t)P.seed * 0xD1342543DE82EF95ULL);
  for (int net = 0; net < 2; net++) for (int l = 0; l < LAYERS; l++) {
    int a, b; const int at = layer(OBS, net ? 1 : ACT, l, &a, &b);
    const float s = sqrtf(2.f / a) * (l < LAYERS - 1 ? 1 : net ? 0.5f : 0.02f);
    for (int i = 0; i < a * b; i++) w[(net ? WA : 0) + at + i] = bell_draw(&r) * s;
  }
  for (int j = 0; j < ACT; j++) w[WA + WC + j] = log(P.sigma);
  lr = P.rate;
  for (int j = 0; j < OBS; j++) eye.var[j] = 1;
  focus();
  if (*P.from && !resume(P.from)) { fprintf(stderr, "cannot read %s\n", P.from); return 1; }
  if (P.fresh > 0) for (int j = 0; j < ACT; j++) w[WA + WC + j] = log(P.fresh); // explore again
  for (int c = 0; c < G; c++) for (int l = 0; l < LANES; l++) { env[c].rng[l] = dice(&r); enroll(&env[c], &book, l, 0, 0, 0); }
  for (int i = 1; i < (int)P.threads; i++) { pthread_t t; pthread_create(&t, 0, hand, (void *)(intptr_t)i); }
  if (P.exam) return exam();
  for (int c = 0; c < G; c++) for (int l = 0; l < LANES; l++) begin(&env[c], l);

  char path[1024];
  mkdir(P.out, 0755);
  snprintf(path, sizeof path, "%s/log.csv", P.out);
  FILE *log_ = fopen(path, *P.from ? "a" : "w");
  if (!*P.from) fprintf(log_, "iteration,samples,seconds,reward,length,falls,kl,lr,sigma,value,pass,pass_on,set,set_on,spike,spike_on,serve,serve_on\n");
  printf("%d robots, %d sessions, balls %d/%d/%d/%d, %d weights\n", N, book.n, pile[0].n, pile[1].n, pile[2].n, pile[3].n, W);
  const double begun = clock_s();
  double shown[KINDS][5] = {0};
  if (eye.n == 0) { // first look around, so that observations have a scale
    for (t_now = 0; t_now < T; t_now++) { parallel(packs, decide); parallel(G, practise); }
    adjust(); eye.n = 1e5; memset(note, 0, sizeof note);
  }
  for (int it = 1; it <= (int)P.iterations; it++) {
    const double t0 = clock_s();
    memset(note, 0, sizeof note); memset(lesson, 0, sizeof lesson);
    for (t_now = 0; t_now < T; t_now++) { parallel(packs, decide); parallel(G, practise); }
    parallel(packs, decide); // the value of where they ended up
    gather_notes();
    const double t1 = clock_s();
    parallel(16, look_back);
    double a = 0, b = 0;
    for (long i = 0; i < rows; i++) { a += adv[i]; b += (double)adv[i] * adv[i]; }
    a /= rows; b = sqrt(b / rows - a * a) + 1e-6; adv_mean = a; adv_scale = 1 / b;
    for (int j = 0; j < ACT; j++) old_sigma[j] = expf(w[WA + WC + j]);
    for (long i = 0; i < rows; i++) order[i] = i;
    for (int ep = 0; ep < (int)P.epochs; ep++) {
      for (long i = rows - 1; i > 0; i--) { const long j = dice(&r) % (i + 1); const int x = order[i]; order[i] = order[j]; order[j] = x; }
      for (int mb = 0; mb < (int)P.batches; mb++) {
        batch_at = rows * mb / (int)P.batches; batch_n = rows * (mb + 1) / (int)P.batches - batch_at;
        double before = 0, count = 0;
        for (int i = 0; i < MAX_THREADS; i++) { before -= lesson[i].kl; count -= lesson[i].n; }
        parallel((batch_n + CHUNK - 1) / CHUNK, study);
        for (int i = 0; i < MAX_THREADS; i++) { before += lesson[i].kl; count += lesson[i].n; }
        const double kl = before / count;
        if (kl > 2 * P.kl) lr = fmax(1e-5, lr / 1.5); else if (kl < 0.5 * P.kl && kl > 0) lr = fmin(2e-3, lr * 1.5);
        parallel(SLICES, sum_up);
        double n2 = 0; for (int i = 0; i < SLICES; i++) n2 += norm2[i];
        if (n2 != n2) { fprintf(stderr, "the gradient is not a number\n"); return 1; }
        shrink = fmin(1, 1 / (sqrt(n2) + 1e-9)); steps++;
        parallel(SLICES, adam);
        for (int j = 0; j < ACT; j++) { float *s = &w[WA + WC + j]; *s = fminf(fmaxf(*s, log(P.floor)), 0.2f); }
      }
    }
    adjust();
    total += rows;
    // What happened.
    for (int i = 1; i < MAX_THREADS; i++) { note[0].reward += note[i].reward; note[0].ended += note[i].ended; note[0].fell += note[i].fell; note[0].length += note[i].length; note[0].ticks += note[i].ticks; for (int k = 0; k < 12; k++) note[0].part[k] += note[i].part[k]; lesson[0].kl += lesson[i].kl; lesson[0].value += lesson[i].value; lesson[0].n += lesson[i].n; lesson[0].clipped += lesson[i].clipped; }
    double sg = 0; for (int j = 0; j < ACT; j++) sg += exp(w[WA + WC + j]) / ACT;
    for (int k = 0; k < KINDS; k++) { // running averages over the last few thousand balls
      const double n = note[0].ball[k][0], f = n / (n + 400);
      if (n) { for (int i = 1; i < 4; i++) shown[k][i] += (note[0].ball[k][i] / n - shown[k][i]) * f; shown[k][4] += (note[0].miss[k] / n - shown[k][4]) * f; }
      weight[k] = 0.25 + (1 - shown[k][3]);
    }
    const double t2 = clock_s(), n = note[0].ticks;
    fprintf(log_, "%ld,%ld,%.1f,%.4f,%.1f,%.4f,%.4f,%.2e,%.3f,%.3f", total / rows, total, t2 - begun, note[0].reward / n * RATE, note[0].length / (note[0].ended + 1e-9), note[0].fell / (n / RATE), lesson[0].kl / lesson[0].n, lr, sg, lesson[0].value / lesson[0].n);
    for (int k = 0; k < KINDS; k++) fprintf(log_, ",%d,%d", note[0].ball[k][0], note[0].ball[k][3]);
    fprintf(log_, "\n"); fflush(log_);
    if (it % 10 == 0 || it == 1) {
      printf("%5ld %6.1fM %5.0fs %3.0fk/s (%.2f+%.2f) r %.2f falls/s %.3f len %3.0f kl %.4f lr %.1e s %.2f v %.2f |", total / rows, total / 1e6, t2 - begun, rows / (t2 - t0) / 1e3, t1 - t0, t2 - t1, note[0].reward / n * RATE, note[0].fell / (n / RATE), note[0].length / (note[0].ended + 1e-9), lesson[0].kl / lesson[0].n, lr, sg, lesson[0].value / lesson[0].n);
      for (int k = 0; k < KINDS; k++) printf(" %s %2.0f/%2.0f/%2.0f %.2f", NAME[k], 100 * shown[k][1], 100 * shown[k][2], 100 * shown[k][3], shown[k][4]);
      printf(" | far %.2f q %.2f [%.2f %.2f %.2f %.2f %.2f %.2f %.2f %.2f]\n", note[0].part[8] / n, note[0].part[9] / n, note[0].part[0] / n, note[0].part[1] / n, note[0].part[2] / n, note[0].part[3] / n, note[0].part[4] / n, note[0].part[5] / n, note[0].part[6] / n, note[0].part[7] / n);
    }
    if (it % (int)P.save == 0 || it == (int)P.iterations) { snprintf(path, sizeof path, "%06ld.bin", total / rows); keep(path); keep("last.bin"); }
  }
  return 0;
}

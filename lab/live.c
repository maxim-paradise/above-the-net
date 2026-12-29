// The lab in the browser: up to eight robots with the simulator, the senses and the network they were trained with.
// The page writes the coach's movements and the balls into rings, calls decide, eight times go, and judge for every
// tick of 20 ms, and reads back where everybody is.
//
//   make -C lab page        # clang for the object, wasm-ld for the module; twice, with and without SIMD
#define KNOBS
#include "task.h"
#include "net.h"
#define API __attribute__((visibility("default")))
enum { ROBOTS = 8, GROUPS = ROBOTS / LANES, RING = 64, BALLS = 8, STATE = 96, NETS = 8, SIZE = WEIGHTS(OBS, ACT) };
static Env env[GROUPS];
static int16_t pages[ROBOTS * RING * 36];
static float balls[ROBOTS * BALLS * EVENT], fly[ROBOTS * BALLS], w[NETS][SIZE], eye[NETS][2][OBS], state[ROBOTS][STATE], inside[ROBOTS][H1 + H2 + H3 + ACT];
static int uses[ROBOTS], fresh[ROBOTS]; // which network moves which robot, and who has just begun
static const Book book = {ROBOTS, RING, BALLS, pages, balls, fly, 1};

API int16_t *page_ring(void) { return pages; }
API float *ball_ring(void) { return balls; }
API float *weights(int net) { return w[net]; }
API float *glasses(int net) { return eye[net][0]; } // what to take off every sensation, then how much to stretch it
API void use(int i, int net) { uses[i] = net; }
API float *robot(int i) { return state[i]; }
API float *mind(int i) { return inside[i]; } // what every neuron says
/** Put robot i where the coach is at this frame. */
API void enrol(int i, int frame) { env[i / LANES].rng[i % LANES] = 0x9E3779B97F4A7C15ULL * (uint64_t)(i + 1); fresh[i] = 1; enroll(&env[i / LANES], &book, i % LANES, i, frame, 0); }
/** The page has written ball number n for robot i: how long will it fly afterwards? */
API void thrown(int i, int n) {
  const float *e = event(&book, i, n);
  Shot x = {{e[12], e[13], e[14]}, {e[15], e[16], e[17]}, {0, 0, 0}};
  fly[i * BALLS + n % BALLS] = flying(x, TO_Z[(int)e[0]]);
}
// ---------------------------------------------------------------- the engineer's knobs
// Everything that may be changed from outside, in the order of src/lab/knobs.js, with hard stops on both sides: the page
// has its own limits, but this is the last line. A number that is none leaves the knob where it is.
enum { K_GRAVITY, K_AIR, K_GRIP, K_BALL, K_LOAD, K_STRENGTH, K_DELAY, K_NOISE, K_SHARE, K_SUPPORT, K_LESION, K_EYES, KNOBS_ };
static const float STOPS[KNOBS_][3] = { // lowest, highest, as trained
  {7, 12, 9.81f}, {0, 4, 1}, {0.25f, 1.2f, 0.8f}, {0.18f, 0.4f, 0.27f}, {0, 6, 0}, {0.3f, 1.3f, 1}, {0, 4, 0}, {0, 4, 0}, {0, 1, 1}, {0, 1, 1}, {0, 0.9f, 0}, {0, 1, 1}};
static float knob[KNOBS_] = {9.81f, 1, 0.8f, 0.27f, 0, 1, 0, 0, 1, 1, 0, 1};
enum { LATE = 5 };
static float orders[LATE][ROBOTS][NJ]; static int hour;
API float stop(int k, int which) { return k >= 0 && k < KNOBS_ && which >= 0 && which < 3 ? STOPS[k][which] : 0; }
API float set(int k, float v) {
  if (k < 0 || k >= KNOBS_) return 0;
  static volatile union { float f; uint32_t i; } raw; raw.f = v;
  if ((raw.i & 0x7f800000u) != 0x7f800000u) knob[k] = fminf(fmaxf(v, STOPS[k][0]), STOPS[k][1]); // the compiler does not believe in NaN, so look at the bits
  world.gravity = knob[K_GRAVITY]; world.air = knob[K_AIR]; world.grip = knob[K_GRIP]; world.ball = knob[K_BALL]; world.load = knob[K_LOAD]; world.strength = knob[K_STRENGTH];
  SUPPORT = knob[K_SUPPORT];
  return knob[k];
}
/** Sensors are never perfect: what each kind of sensation is off by, one standard deviation at level 1. */
static void blur(float *x, uint64_t *r) {
  static const struct { int from, to; float by; } OFF[] = {{0, 3, 0.015f}, {3, 6, 0.03f}, {6, 9, 0.08f}, {27, 56, 0.01f}, {56, 85, 0.06f}, {203, 206, 0.02f}, {206, 209, 0.03f}, {215, 224, 0.02f}}; // up, spin, speed, joints, their speed, the ball, its speed, the ball from the hands
  for (int k = 0; k < 8; k++) for (int j = OFF[k].from; j < OFF[k].to; j++) {
    float n = -6; for (int i = 0; i < 12; i++) n += chance(r); // twelve dice make a bell
    x[j] += n * OFF[k].by * knob[K_NOISE];
  }
}
/** A neuron keeps its rank for good, so a bigger lesion always contains the smaller one. */
static int lost(int layer_, int i) { uint32_t h = (uint32_t)(layer_ * 4096 + i + 1) * 2654435761u; h ^= h >> 15; h *= 2246822519u; h ^= h >> 13; return (h >> 8) * (1.f / (1 << 24)) < knob[K_LESION]; }
static void ponder(const float *net, const float *x, float *h[LAYERS]) { // `think` with holes in it
  for (int l = 0; l < LAYERS; l++) {
    int r, c; const int at = layer(OBS, ACT, l, &r, &c);
    through(net + at, r, c, 1, l ? h[l - 1] : x, h[l]);
    if (l < LAYERS - 1) { bend(h[l], c); for (int i = 0; i < c; i++) if (lost(l, i)) h[l][i] = 0; }
  }
}
API void decide(int robots) {
  static float o[ROBOTS * OBS], act[ROBOTS * ACT];
  for (int g = 0; g * LANES < robots; g++) feel(&env[g], &book, o + g * LANES * OBS);
  for (int i = 0; i < robots; i++) {
    float *x = o + i * OBS, *t = inside[i], *h[LAYERS] = {t, t + H1, t + H1 + H2, t + H1 + H2 + H3};
    const float *m = eye[uses[i]][0], *k = eye[uses[i]][1];
    if (knob[K_NOISE] > 0) blur(x, &env[i / LANES].rng[i % LANES]);
    for (int j = 0; j < OBS; j++) { const float v = (x[j] - m[j]) * k[j]; x[j] = v < -6 ? -6 : v > 6 ? 6 : v; }
    if (knob[K_EYES] < 0.5f) for (int j = 203; j < 224; j++) if (j < 209 || j > 214) x[j] = 0; // the average ball instead of this one
    if (knob[K_LESION] > 0) ponder(w[uses[i]], x, h); else think(w[uses[i]], OBS, ACT, 1, x, h);
    for (int j = 0; j < ACT; j++) act[i * ACT + j] = t[H1 + H2 + H3 + j] * knob[K_SHARE];
  }
  for (int g = 0; g * LANES < robots; g++) obey(&env[g], &book, act + g * LANES * ACT);
  // Orders may take a while to reach the motors.
  const int d = (int)(knob[K_DELAY] + 0.5f);
  hour = (hour + 1) % LATE;
  for (int i = 0; i < robots; i++) {
    real *aim = env[i / LANES].s.aim; const int l = i % LANES;
    for (int j = 0; j < NJ; j++) orders[hour][i][j] = AT(aim[j], l);
    if (fresh[i]) { for (int q = 0; q < LATE; q++) for (int j = 0; j < NJ; j++) orders[q][i][j] = AT(aim[j], l); fresh[i] = 0; }
    if (d) for (int j = 0; j < NJ; j++) AT(aim[j], l) = orders[(hour + LATE - d) % LATE][i][j];
  }
}
API void move(int robots) { for (int g = 0; g * LANES < robots; g++) go(&env[g], 1); }
API void grade(int robots) { for (int g = 0; g * LANES < robots; g++) judge(&env[g], &book); }
/** Somebody pushes robot i. */
API void push(int i, float x, float y, float z) { Sim *s = &env[i / LANES].s; AT(s->shove.x, i % LANES) = x; AT(s->shove.y, i % LANES) = y; AT(s->shove.z, i % LANES) = z; }
/** Pelvis 0-2, turn 3-6, joints 7-35, ball 36-38 and its speed 39-41 and spin 42-44, motors 45-73, then flags. 88-92: what the referee says. */
API void tell(int i) {
  const Env *e = &env[i / LANES]; const Sim *s = &e->s; const int l = i % LANES; float *o = state[i];
  o[0] = AT(s->pos.x, l); o[1] = AT(s->pos.y, l); o[2] = AT(s->pos.z, l);
  for (int k = 0; k < 4; k++) o[3 + k] = AT(s->rot[k], l);
  for (int k = 0; k < NJ; k++) { o[7 + k] = AT(s->q[k], l); o[45 + k] = AT(s->torque[k], l) / TORQUE[k]; }
  o[36] = AT(s->ball.x, l); o[37] = AT(s->ball.y, l); o[38] = AT(s->ball.z, l); o[39] = AT(s->ballv.x, l); o[40] = AT(s->ballv.y, l); o[41] = AT(s->ballv.z, l); o[42] = AT(s->ballw.x, l); o[43] = AT(s->ballw.y, l); o[44] = AT(s->ballw.z, l);
  float load[2] = {0, 0}, hit = 0;
  for (int k = 0; k < SOLES; k++) for (int q = 0; q < 4; q++) load[k / (SOLES / 2)] += AT(s->f[k][q], l);
  for (int k = 0; k < SHAPES; k++) for (int q = 0; q < 4; q++) hit += AT(s->f[SOLES + SHAPES + k][q], l);
  o[74] = load[0]; o[75] = load[1]; o[76] = hit;
  o[77] = e->held[l]; o[78] = e->touched[l]; o[79] = e->fault[l]; o[80] = e->judged[l]; o[81] = e->miss[l]; o[82] = e->done[l]; o[83] = e->ev[l]; o[84] = e->frame[l];
  o[88] = e->call[l].good; o[89] = e->call[l].miss; o[90] = e->call[l].x; o[91] = e->call[l].y; o[92] = e->call[l].net;
  o[85] = AT(s->vel.x, l); o[86] = AT(s->vel.y, l); o[87] = AT(s->vel.z, l);
}
#ifdef __wasm__
void *memcpy(void *restrict to, const void *restrict from, size_t n) { __asm__("local.get %0\nlocal.get %1\nlocal.get %2\nmemory.copy 0, 0" :: "r"(to), "r"(from), "r"(n)); return to; }
void *memset(void *to, int c, size_t n) { __asm__("local.get %0\nlocal.get %1\nlocal.get %2\nmemory.fill 0" :: "r"(to), "r"(c), "r"(n)); return to; }
#endif

// The practice: ten-second sessions written by lab/coach.mjs, what the robot feels, what it is praised for.
#pragma once
#ifdef __wasm__
#include "bare.h"
#else
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#endif
#include "sim.h"

#ifndef SOON
#define SOON 0.06f // a ball this close to its hit is not thrown at somebody who has just begun
#endif
enum { RATE = 50, OBS = 232, ACT = NJ, EVENT = 23 };
enum { PASS, SET, SPIKE, SERVE, KINDS };
static const float TICK = 1.f / RATE;
static const float NET_Z = 1.5f, COURT = 4.5f, WIDE_Y = 2.6f, REACH = 0.65f; // the net, half a court, and how far a team mate can reach
static const float TO_Z[KINDS] = {1.38f, 1.70f, BALL_R, BALL_R}; // where a ball should come down again: at the setter, at the hitter, on the floor

typedef struct { int n, frames, events; const int16_t *f; const float *e; float *fly; int ring; const int16_t *turn; } Book; // ring: written while it is read, in the browser
enum { TURN = 2 + 16 * 36 }; // a coach who changes its mind: at picture [0] about all pictures after [0] + [1], and the sixteen it had in mind before
FN const float *event(const Book *b, int session, int i) { return b->e + (session * b->events + (b->ring ? i % b->events : i)) * EVENT; }
FN void unpack(const int16_t *f, float *o) {
  for (int i = 0; i < 3; i++) o[i] = f[i] * (1 / 4000.f);
  for (int i = 3; i < 7; i++) o[i] = f[i] * (1 / 32767.f);
  for (int i = 7; i < 36; i++) o[i] = f[i] * (1 / 8000.f);
}
/** Reference pose number k of a session: pelvis place, turn (w x y z), joints. */
FN void page(const Book *b, int session, int k, float *o) {
  unpack(b->f + ((long)session * b->frames + (k < 0 ? 0 : b->ring ? k % b->frames : k >= b->frames ? b->frames - 1 : k)) * 36, o);
}
/** The same as the coach has it in mind at picture `now`: before it sees where a team mate's ball really goes, it is wrong. */
FN void plan(const Book *b, int session, int now, int k, float *o) {
  if (b->turn) for (int i = 0; i < b->events; i++) {
    const int16_t *t = b->turn + ((long)session * b->events + i) * TURN;
    if (t[0] < 0) break;
    if (now < t[0] && k > t[0] + t[1] && k <= t[0] + t[1] + 16) { unpack(t + 2 + (k - t[0] - t[1] - 1) * 36, o); return; }
  }
  page(b, session, k, o);
}

// ---------------------------------------------------------------- a ball on its own
typedef struct { float p[3], v[3], w[3]; } Shot;
static void drift(Shot *b, float h) {
  float k = -DRAG * AIR * sqrtf(b->v[0] * b->v[0] + b->v[1] * b->v[1] + b->v[2] * b->v[2]), a[3] = {k * b->v[0] + LIFT * AIR * (b->w[1] * b->v[2] - b->w[2] * b->v[1]), k * b->v[1] + LIFT * AIR * (b->w[2] * b->v[0] - b->w[0] * b->v[2]), k * b->v[2] + LIFT * AIR * (b->w[0] * b->v[1] - b->w[1] * b->v[0]) - PULL};
  for (int i = 0; i < 3; i++) { b->p[i] += b->v[i] * h + 0.5f * a[i] * h * h; b->v[i] += a[i] * h; }
}
/** How long a shot flies until it comes down through height z. */
static float flying(Shot b, float z) {
  float t = 0;
  while (t < 2.5f) { const float was = b.p[2]; drift(&b, 0.01f); t += 0.01f; if (b.v[2] < 0 && b.p[2] < z) return t - 0.01f * (z - b.p[2]) / (was - b.p[2] + 1e-6f); }
  return t;
}
#ifndef __wasm__
static float *flights(const Book *b) {
  float *fly = malloc(sizeof(float) * b->n * b->events);
  for (int s = 0; s < b->n; s++) for (int i = 0; i < b->events; i++) {
    const float *e = event(b, s, i);
    Shot x = {{e[12], e[13], e[14]}, {e[15], e[16], e[17]}, {0, 0, 0}};
    fly[s * b->events + i] = e[0] < 0 ? 0 : flying(x, TO_Z[(int)e[0]]);
  }
  return fly;
}
#endif

// ---------------------------------------------------------------- one group of robots at practice
/** What a referee says about a ball that has left the hands: did it work, how far from the target did it come down, where, and how high was it over the net? */
typedef struct { int good; float miss, x, y, net; } Call;
typedef struct {
  Sim s, ref;                                 // the robot, and how the coach would do it right now
  real act[ACT], last[ACT], hit[SHAPES];
  int stale;                                  // somebody has just begun: `ref` is not theirs yet
  int session[LANES], frame[LANES], ev[LANES], age[LANES], held[LANES], touched[LANES], left[LANES], fault[LANES], judged[LANES];
  float miss[LANES];                          // how far from its target the last ball will be when it should be there, -1: not yet known
  Call call[LANES];
  uint64_t rng[LANES];
  // what the trainer reads after each tick
  float reward[LANES]; int done[LANES], late[LANES]; float part[12][LANES];
  int tally[KINDS][4][LANES];                 // balls, touched, clean, on target
  float sum[KINDS][LANES];
} Env;
enum { KEYS = 12 };
static const int KEY[KEYS] = {0, 4, 6, 10, 12, 15, 18, 19, 22, 25, 26, 29};

FN uint64_t dice(uint64_t *s) { *s ^= *s << 13; *s ^= *s >> 7; *s ^= *s << 17; return *s * 0x2545F4914F6CDD1DULL; }
FN float chance(uint64_t *s) { return (dice(s) >> 40) * (1.f / (1 << 24)); }
FN float spread(uint64_t *s, float r) { return (2 * chance(s) - 1) * r; }
FN float act_scale(int j) { return 0.3f * TORQUE[j] / KP[j]; }

static void launch(Env *e, int l, const Shot *b) {
  AT(e->s.ball.x, l) = b->p[0]; AT(e->s.ball.y, l) = b->p[1]; AT(e->s.ball.z, l) = b->p[2];
  AT(e->s.ballv.x, l) = b->v[0]; AT(e->s.ballv.y, l) = b->v[1]; AT(e->s.ballv.z, l) = b->v[2] + 0.5f * PULL * STEP; // a semi-implicit step falls a little too fast
  AT(e->s.ballw.x, l) = b->w[0]; AT(e->s.ballw.y, l) = b->w[1]; AT(e->s.ballw.z, l) = b->w[2];
  e->held[l] = 0; e->touched[l] = e->left[l] = e->fault[l] = e->judged[l] = 0; e->miss[l] = -1; e->call[l] = (Call){0, -1, 0, 0, -1};
}
static void park(Env *e, int l) {
  const Shot far = {{500, 0, 1}, {0, 0, 0}, {0, 0, 0}};
  launch(e, l, &far); e->held[l] = 1; e->judged[l] = 1;
}
/** Put robot l into a session, in the middle of the coach's movement. */
static void enroll(Env *e, const Book *b, int l, int session, int frame, float noise) {
  uint64_t *r = &e->rng[l];
  float now[36], next[36];
  e->session[l] = session; e->frame[l] = frame; e->age[l] = 0; e->stale = 1;
  page(b, session, frame, now); page(b, session, frame + 1, next);
  AT(e->s.pos.x, l) = now[0]; AT(e->s.pos.y, l) = now[1]; AT(e->s.pos.z, l) = now[2] + 0.005f;
  AT(e->s.vel.x, l) = (next[0] - now[0]) * RATE; AT(e->s.vel.y, l) = (next[1] - now[1]) * RATE; AT(e->s.vel.z, l) = (next[2] - now[2]) * RATE;
  float d = now[3] * next[3] + now[4] * next[4] + now[5] * next[5] + now[6] * next[6], g = d < 0 ? -2.f * RATE : 2.f * RATE; // spin: 2 (next - now) now^-1
  float *a = now + 3, dq[4] = {(d < 0 ? -next[3] : next[3]) - a[0], (d < 0 ? -next[4] : next[4]) - a[1], (d < 0 ? -next[5] : next[5]) - a[2], (d < 0 ? -next[6] : next[6]) - a[3]};
  g = 2.f * RATE;
  AT(e->s.spin.x, l) = g * (-dq[0] * a[1] + dq[1] * a[0] - dq[2] * a[3] + dq[3] * a[2]);
  AT(e->s.spin.y, l) = g * (-dq[0] * a[2] + dq[1] * a[3] + dq[2] * a[0] - dq[3] * a[1]);
  AT(e->s.spin.z, l) = g * (-dq[0] * a[3] - dq[1] * a[2] + dq[2] * a[1] + dq[3] * a[0]);
  float n = 0;
  for (int i = 0; i < 4; i++) { AT(e->s.rot[i], l) = a[i] + spread(r, 0.02f * noise); n += AT(e->s.rot[i], l) * AT(e->s.rot[i], l); }
  for (int i = 0; i < 4; i++) AT(e->s.rot[i], l) /= sqrtf(n);
  for (int j = 0; j < NJ; j++) {
    AT(e->s.q[j], l) = fminf(fmaxf(now[7 + j] + spread(r, 0.06f * noise), LO[j]), HI[j]);
    AT(e->s.dq[j], l) = fminf(fmaxf((next[7 + j] - now[7 + j]) * RATE, -32), 32) + spread(r, 0.4f * noise);
    AT(e->s.aim[j], l) = now[7 + j]; AT(e->act[j], l) = AT(e->last[j], l) = 0;
  }
  for (int i = 0; i < TOUCHES; i++) for (int k = 0; k < 4; k++) AT(e->s.f[i][k], l) = 0;
  AT(e->s.shove.x, l) = AT(e->s.shove.y, l) = AT(e->s.shove.z, l) = 0;
  // A ball that is already on its way.
  const float t = frame * TICK;
  park(e, l);
  for (e->ev[l] = 0; e->ev[l] < b->events; e->ev[l]++) {
    const float *v = event(b, session, e->ev[l]);
    if (v[0] < 0 || v[1] > t) break;
    if (v[2] < t + SOON) continue;
    Shot x = {{v[3], v[4], v[5]}, {v[6], v[7], v[8]}, {v[9], v[10], v[11]}};
    for (float s = v[1]; s < t - 1e-4f; s += 0.01f) drift(&x, fminf(0.01f, t - s));
    launch(e, l, &x); e->ev[l]++;
    break;
  }
}
/** Turn into the frame of the pelvis, but only about the vertical. */
FN vec heading(vec v, real c, real s) { return V(c * v.x + s * v.y, c * v.y - s * v.x, v.z); }

static void example(Env *e, const Book *b);
/** What the robot knows: its body, what the coach would do, the ball. */
static void feel(Env *e, const Book *b, float *out) {
  Sim *s = &e->s;
  if (e->stale) { look(s); example(e, b); e->stale = 0; }
  real o[OBS]; int n = 0;
  float now[36], next[36], soon[36], then[36];
  real rp[3][3], ry[2][2], q[NJ], dq[NJ], ahead[NJ], rq[4], rv[3], ball[27];
  for (int l = 0; l < LANES; l++) {
    const int k = e->frame[l], ss = e->session[l];
    page(b, ss, k, now); page(b, ss, k + 1, next); plan(b, ss, k, k + 6, soon); plan(b, ss, k, k + 16, then);
    for (int i = 0; i < 3; i++) { AT(rp[0][i], l) = next[i]; AT(rp[1][i], l) = soon[i]; AT(rp[2][i], l) = then[i]; AT(rv[i], l) = (next[i] - now[i]) * RATE; }
    for (int i = 0; i < 4; i++) AT(rq[i], l) = next[3 + i];
    for (int i = 0; i < 2; i++) { const float *z = i ? then + 3 : soon + 3; AT(ry[i][0], l) = 1 - 2 * (z[2] * z[2] + z[3] * z[3]); AT(ry[i][1], l) = 2 * (z[1] * z[2] + z[0] * z[3]); }
    for (int j = 0; j < NJ; j++) { AT(q[j], l) = next[7 + j]; AT(dq[j], l) = (next[7 + j] - now[7 + j]) * RATE; AT(ahead[j], l) = soon[7 + j] - next[7 + j]; }
    // The ball that is coming, or the one that has just gone.
    const float t = k * TICK, *v = event(b, ss, e->ev[l] > 0 ? e->ev[l] - 1 : 0);
    const int on = !e->held[l] && t < v[2] + 0.5f && e->ev[l] > 0;
    AT(ball[0], l) = on; AT(ball[1], l) = on ? fminf(fmaxf(v[2] - t, -0.3f), 1.2f) : 0;
    for (int i = 0; i < 3; i++) { AT(ball[2 + i], l) = on ? v[15 + i] * 0.2f : 0; AT(ball[5 + i], l) = on ? v[12 + i] : AT((&s->p[0].x)[i], l); AT(ball[8 + i], l) = on && ((int)v[0] < SPIKE ? (int)v[0] : SPIKE) == i; }
    AT(ball[11], l) = on && e->touched[l];
  }
  const vec x = s->R[0].a, at = s->p[0];
  real w = 1 / root(x.x * x.x + x.y * x.y + 1e-6f), c = x.x * w, sn = x.y * w;
  const mat R = s->R[0], T = matrix(rq);
#define PUT(v) o[n++] = (v)
#define PUT3(v) { const vec _v = (v); PUT(_v.x); PUT(_v.y); PUT(_v.z); }
  PUT(R.a.z); PUT(R.b.z); PUT(R.c.z);
  PUT3(mul(unturn(&R, s->spin), R1(0.25f)));
  PUT3(heading(s->vel, c, sn));
  PUT(at.z);
  PUT3(mul(heading(sub(V(rp[0][0], rp[0][1], rp[0][2]), at), c, sn), R1(2)));
  vec E[3] = {unturn(&R, T.a), unturn(&R, T.b), unturn(&R, T.c)}; // turn from the robot to the coach
  PUT(0.5f * (E[1].z - E[2].y)); PUT(0.5f * (E[2].x - E[0].z)); PUT(0.5f * (E[0].y - E[1].x));
  PUT3(heading(V(rv[0], rv[1], rv[2]), c, sn));
  for (int i = 0; i < 2; i++) { PUT3(heading(sub(V(rp[i + 1][0], rp[i + 1][1], rp[i + 1][2]), at), c, sn)); PUT(c * ry[i][1] - sn * ry[i][0]); }
  for (int j = 0; j < NJ; j++) PUT(q[j] - s->q[j]);
  for (int j = 0; j < NJ; j++) PUT(0.1f * s->dq[j]);
  for (int j = 0; j < NJ; j++) PUT(q[j]);
  for (int j = 0; j < NJ; j++) PUT(0.1f * dq[j]);
  for (int j = 0; j < NJ; j++) PUT(e->act[j]);
  for (int j = 0; j < NJ; j++) PUT(ahead[j]);
  const real on = ball[0];
  PUT(on); PUT(ball[1]);
  PUT3(mul(heading(sub(s->ball, at), c, sn), on));
  PUT3(mul(heading(s->ballv, c, sn), on * 0.2f));
  PUT3(heading(V(ball[2], ball[3], ball[4]), c, sn));
  PUT3(mul(heading(sub(V(ball[5], ball[6], ball[7]), at), c, sn), on));
  static const float PALM_L[3] = {0.105f, -0.024f, 0}, PALM_R[3] = {0.105f, 0.024f, 0}, FORE[3] = {0.125f, 0, 0};
  vec lp = place(s, L_LEFT_WRIST_YAW, PALM_L), rgt = place(s, L_RIGHT_WRIST_YAW, PALM_R), fa = mul(add(place(s, L_LEFT_ELBOW, FORE), place(s, L_RIGHT_ELBOW, FORE)), R1(0.5f));
  PUT3(mul(heading(sub(s->ball, lp), c, sn), on)); PUT3(mul(heading(sub(s->ball, rgt), c, sn), on)); PUT3(mul(heading(sub(s->ball, fa), c, sn), on));
  PUT(ball[8]); PUT(ball[9]); PUT(ball[10]); PUT(ball[11]);
  // Feet: is there a load on them, should there be.
  for (int f = 0; f < 2; f++) { real load = R1(0); for (int i = 0; i < SOLES / 2; i++) for (int k = 0; k < 4; k++) load += s->f[f * SOLES / 2 + i][k]; PUT(sel(load > 20, R1(1), R1(0))); }
  for (int f = 0; f < 2; f++) PUT(sel(e->ref.p[f ? L_RIGHT_ANKLE_ROLL : L_LEFT_ANKLE_ROLL].z < 0.045f, R1(1), R1(0)));
#undef PUT
#undef PUT3
  for (int l = 0; l < LANES; l++) for (int i = 0; i < OBS; i++) { float v = AT(o[i], l); out[l * OBS + i] = v < -8 ? -8 : v > 8 ? 8 : v; }
  if (n != OBS) __builtin_trap();
}
/** The coach's body at the frame each robot is in. */
static void example(Env *e, const Book *b) {
  Sim *r = &e->ref;
  float now[36], next[36], was[36];
  for (int l = 0; l < LANES; l++) {
    const int k = e->frame[l], ss = e->session[l];
    page(b, ss, k - 1, was); page(b, ss, k, now); page(b, ss, k + 1, next);
    const float h = 0.5f * RATE;
    AT(r->pos.x, l) = now[0]; AT(r->pos.y, l) = now[1]; AT(r->pos.z, l) = now[2];
    AT(r->vel.x, l) = (next[0] - was[0]) * h; AT(r->vel.y, l) = (next[1] - was[1]) * h; AT(r->vel.z, l) = (next[2] - was[2]) * h;
    float *a = was + 3, *c = next + 3, d = a[0] * c[0] + a[1] * c[1] + a[2] * c[2] + a[3] * c[3], sg = d < 0 ? -1 : 1, dq[4], g = 2 * h;
    for (int i = 0; i < 4; i++) dq[i] = sg * c[i] - a[i];
    a = now + 3;
    AT(r->spin.x, l) = g * (-dq[0] * a[1] + dq[1] * a[0] - dq[2] * a[3] + dq[3] * a[2]);
    AT(r->spin.y, l) = g * (-dq[0] * a[2] + dq[1] * a[3] + dq[2] * a[0] - dq[3] * a[1]);
    AT(r->spin.z, l) = g * (-dq[0] * a[3] - dq[1] * a[2] + dq[2] * a[1] + dq[3] * a[0]);
    for (int i = 0; i < 4; i++) AT(r->rot[i], l) = now[3 + i];
    for (int j = 0; j < NJ; j++) { AT(r->q[j], l) = now[7 + j]; AT(r->dq[j], l) = fminf(fmaxf((next[7 + j] - was[7 + j]) * h, -32), 32); }
  }
  look(r);
}
FN real bell(real e2, float s) { real x = -e2 / (s * s); // exp(x), good enough for praise
  x = most(x, R1(-20)) * 1.4426950408889634f; real f = __builtin_elementwise_floor(x), g = x - f;
#ifdef WIDE
  bits k = __builtin_convertvector(f, bits) + 127;
  return (real)(k << 23) * (1 + g * (0.6931472f + g * (0.2402265f + g * (0.0555041f + g * 0.0096787f))));
#else
  return ldexpf(1.f, (int)f) * (1 + g * (0.6931472f + g * (0.2402265f + g * (0.0555041f + g * 0.0096787f))));
#endif
}
static int may(int kind, int shape) { // which parts of the body are allowed to play the ball
  const int fore = shape == G_LEFT_ELBOW || shape == G_LEFT_WRIST || shape == G_RIGHT_ELBOW || shape == G_RIGHT_WRIST, hand = shape == G_LEFT_HAND || shape == G_RIGHT_HAND;
  return kind == PASS ? fore || hand : hand || shape == G_LEFT_WRIST || shape == G_RIGHT_WRIST;
}
/** Where the ball that has just left will be when it should arrive, compared with where it should arrive. */
static float verdict(const Env *e, const Book *b, int l) {
  const int i = e->ev[l] - 1, kind = (int)event(b, e->session[l], i)[0];
  const float *v = event(b, e->session[l], i);
  Shot x = {{AT(e->s.ball.x, l), AT(e->s.ball.y, l), AT(e->s.ball.z, l)}, {AT(e->s.ballv.x, l), AT(e->s.ballv.y, l), AT(e->s.ballv.z, l) - 0.5f * PULL * STEP}, {AT(e->s.ballw.x, l), AT(e->s.ballw.y, l), AT(e->s.ballw.z, l)}};
  float left = v[2] + b->fly[e->session[l] * b->events + (b->ring ? i % b->events : i)] - e->frame[l] * TICK;
  for (; left > 0; left -= 0.02f) drift(&x, fminf(0.02f, left));
  const float dx = x.p[0] - v[18], dy = x.p[1] - v[19], dz = x.p[2] - TO_Z[kind];
  return sqrtf(dx * dx + dy * dy + dz * dz);
}

/** Follow the ball to the end of its flight. */
static Call referee(const Env *e, const Book *b, int l) {
  const float *v = event(b, e->session[l], e->ev[l] - 1);
  const int kind = (int)v[0], over = kind >= SPIKE;
  const float c = v[20], s = v[21], z = TO_Z[kind];
  Shot x = {{AT(e->s.ball.x, l), AT(e->s.ball.y, l), AT(e->s.ball.z, l)}, {AT(e->s.ballv.x, l), AT(e->s.ballv.y, l), AT(e->s.ballv.z, l) - 0.5f * PULL * STEP}, {AT(e->s.ballw.x, l), AT(e->s.ballw.y, l), AT(e->s.ballw.z, l)}};
  Call r = {0, 9, 0, 0, -1};
  float was = -1;
  for (int k = 0; k < 600; k++) {
    const float pz = x.p[2], deep = (x.p[0] - v[12]) * c + (x.p[1] - v[13]) * s - v[22]; // metres behind the net
    if (over && was < 0 && deep >= 0 && r.net < 0) r.net = pz;
    was = deep;
    drift(&x, 0.005f);
    if (x.v[2] >= 0 || x.p[2] > z || (pz <= z && x.p[2] > BALL_R)) continue; // on the way up, still too high, or never high enough: wait for the floor
    r.x = x.p[0]; r.y = x.p[1];
    r.miss = sqrtf((r.x - v[18]) * (r.x - v[18]) + (r.y - v[19]) * (r.y - v[19]));
    if (over) { const float side = (r.y - v[13]) * c - (r.x - v[12]) * s; r.good = r.net > NET_Z + BALL_R && deep > 0 && deep < COURT && side < WIDE_Y && side > -WIDE_Y; }
    else r.good = pz > z && r.miss < REACH;
    break;
  }
  r.good = r.good && !e->fault[l];
  return r;
}

/** What the coach's movement asks of every motor: inverse dynamics, with the floor pushing back under the feet that should stand. `lin`, `ang`: how the pelvis speeds up, `ddq`: how the joints do. */
static void need(const Sim *r, vec lin, vec ang, const real *ddq, real *torque) {
  vec f[NB], n[NB], al[NB], ac[NB];
  for (int i = 0; i < NB; i++) {
    const mat *R = &r->R[i];
    const vec w = r->w[i], e = turn(R, fixed(COM[i]));
    if (i) {
      const int up = PARENT[i];
      const vec d = sub(r->p[i], r->p[up]), u = r->w[up];
      al[i] = more(more(al[up], r->axis[i], ddq[i - 1]), cross(u, r->axis[i]), r->dq[i - 1]);
      ac[i] = add(ac[up], add(cross(al[up], d), cross(u, cross(u, d))));
    } else { al[0] = ang; ac[0] = V(lin.x, lin.y, lin.z + GRAVITY); }
    const float *J = INERTIA[i];
    const sym I = {R1(J[0]), R1(J[1]), R1(J[2]), R1(J[3]), R1(J[4]), R1(J[5])};
    f[i] = mul(add(ac[i], add(cross(al[i], e), cross(w, cross(w, e)))), R1(MASS[i]));
    n[i] = add(add(turn(R, times(&I, unturn(R, al[i]))), cross(w, turn(R, times(&I, unturn(R, w))))), cross(e, f[i]));
  }
  for (int i = NB - 1; i > 0; i--) {
    const int up = PARENT[i];
    torque[i - 1] = dot(r->axis[i], n[i]) + ARMATURE[i - 1] * ddq[i - 1];
    f[up] = add(f[up], f[i]); n[up] = add(n[up], add(n[i], cross(sub(r->p[i], r->p[up]), f[i])));
  }
  // Now f[0] and n[0] are what the floor has to give. Where would it press, and how is that shared between the feet?
  const int foot[2] = {L_LEFT_ANKLE_ROLL, L_RIGHT_ANKLE_ROLL};
  static const float MIDDLE[3] = {0.035f, 0, -0.035f};
  const vec O = r->p[0];
  vec F = f[0], c[2]; real on[2];
  for (int i = 0; i < 2; i++) { c[i] = place(r, foot[i], MIDDLE); on[i] = sel(r->p[foot[i]].z < 0.05f, R1(1), R1(0)); }
  F.z = within(F.z, R1(1), R1(3 * GRAVITY * 33.34f));
  const real hold = least(R1(1), 0.7f * F.z / (root(F.x * F.x + F.y * F.y) + 1e-6f));
  F.x *= hold; F.y *= hold;
  const vec at = V(O.x - (O.z * F.x + n[0].y) / F.z, O.y + (n[0].x - O.z * F.y) / F.z, R1(0)), d = sub(c[0], c[1]);
  real x = within(((at.x - c[1].x) * d.x + (at.y - c[1].y) * d.y) / (d.x * d.x + d.y * d.y + 1e-4f), R1(0), R1(1));
  x = sel(on[0] > on[1], R1(1), sel(on[1] > on[0], R1(0), x));
  const vec off = sub(at, more(mul(c[0], x), c[1], 1 - x));
  const real twist = within(n[0].z - (at.x - O.x) * F.y + (at.y - O.y) * F.x, -0.06f * F.z, 0.06f * F.z), any_ = most(on[0], on[1]);
  for (int i = 0; i < 2; i++) {
    const mat *R = &r->R[foot[i]];
    const real part = any_ * (i ? 1 - x : x), ahead = within(off.x * R->a.x + off.y * R->a.y, R1(-0.07f), R1(0.08f)), side = within(off.x * R->b.x + off.y * R->b.y, R1(-0.025f), R1(0.025f));
    const vec p = V(c[i].x + ahead * R->a.x + side * R->b.x, c[i].y + ahead * R->a.y + side * R->b.y, R1(0)), G = mul(F, part);
    for (int j = 1 + i * 6; j < 7 + i * 6; j++) torque[j - 1] -= dot(r->axis[j], cross(sub(p, r->p[j]), G)) + r->axis[j].z * twist * part;
  }
}
/** The network has decided: where the motors should go in this tick. `act`: one row of ACT numbers per robot. */
#ifdef KNOBS
static float SUPPORT = 1; // how much of the coach's torques the motors get for free
#else
#define SUPPORT 1
#endif
static void obey(Env *e, const Book *b, const float *act) {
  Sim *s = &e->s;
  // Between this page and the next one the motors should do what the coach's body would have to do.
  real ddq[NJ], base[NJ], torque[NJ]; vec lin, ang;
  for (int l = 0; l < LANES; l++) {
    float w[4][36], turn_[3][3];
    for (int k = 0; k < 4; k++) page(b, e->session[l], e->frame[l] - 1 + k, w[k]);
    const float h = 0.5f * RATE * RATE;
    for (int i = 0; i < 3; i++) AT((&lin.x)[i], l) = (w[3][i] - w[2][i] - w[1][i] + w[0][i]) * h;
    for (int k = 0; k < 3; k++) {
      const float *a = w[k] + 3, *c = w[k + 1] + 3, sg = a[0] * c[0] + a[1] * c[1] + a[2] * c[2] + a[3] * c[3] < 0 ? -2.f * RATE : 2.f * RATE;
      turn_[k][0] = sg * (-c[0] * a[1] + c[1] * a[0] - c[2] * a[3] + c[3] * a[2]);
      turn_[k][1] = sg * (-c[0] * a[2] + c[1] * a[3] + c[2] * a[0] - c[3] * a[1]);
      turn_[k][2] = sg * (-c[0] * a[3] - c[1] * a[2] + c[2] * a[1] + c[3] * a[0]);
    }
    for (int i = 0; i < 3; i++) AT((&ang.x)[i], l) = (turn_[2][i] - turn_[0][i]) * (0.5f * RATE);
    for (int j = 0; j < NJ; j++) {
      AT(ddq[j], l) = (w[3][7 + j] - w[2][7 + j] - w[1][7 + j] + w[0][7 + j]) * h;
      AT(base[j], l) = 0.5f * (w[1][7 + j] + w[2][7 + j]) + (w[2][7 + j] - w[1][7 + j]) * RATE * KD[j] / KP[j];
    }
    if (e->held[l]) { AT(s->ball.z, l) = 1; AT(s->ballv.z, l) = 0; }
  }
  need(&e->ref, lin, ang, ddq, torque);
  memcpy(e->last, e->act, sizeof e->act);
  for (int j = 0; j < NJ; j++) {
    for (int l = 0; l < LANES; l++) AT(e->act[j], l) = fminf(fmaxf(act[l * ACT + j], -6), 6);
    s->aim[j] = within(base[j] + within(torque[j], R1(-TORQUE[j]), R1(TORQUE[j])) * (SUPPORT / KP[j]) + e->act[j] * act_scale(j), R1(LO[j] - 2), R1(HI[j] + 2));
  }
  for (int i = 0; i < SHAPES; i++) e->hit[i] = R1(0);
}
/** Is a ball so close that it could touch somebody within 20 ms? Then the steps have to be small. */
static int close_by(const Env *e) {
  const Sim *s = &e->s;
  bits close = s->ball.x > 1e6f;
  for (int i = 0; i < SHAPES; i++) {
    vec a = place(s, SHAPE_LINK[i], SHAPE_A[i]), c = place(s, SHAPE_LINK[i], SHAPE_B[i]), u = sub(c, a), w = sub(s->ball, a);
    real x = within(dot(u, w) / (dot(u, u) + 1e-12f), R1(0), R1(1));
    close = close | (length(sub(s->ball, more(a, u, x))) - SHAPE_R[i] - BALL_R < 0.02f * length(sub(s->ballv, s->v[SHAPE_LINK[i]])) + 0.05f);
  }
  return any(close);
}
/** One step of the world. What touched the ball is remembered until the end of the tick. */
static void go(Env *e, int fine) {
  step(&e->s, fine ? 0.0025f : 0.005f);
  if (fine) for (int i = 0; i < SHAPES; i++) { const real *f = e->s.f[SOLES + SHAPES + i]; e->hit[i] += f[0] + f[1] + f[2] + f[3]; }
}
/** The tick is over: how was it? */
static void judge(Env *e, const Book *b) {
  Sim *s = &e->s;
  const real *hit = e->hit;
  real crash = R1(0);
  for (int i = 0; i < SHAPES; i++) for (int q = 0; q < 4; q++) crash += sel(s->f[SOLES + i][q] > 0, R1(0.25f), R1(0));
  for (int i = 0; i < PAIRS; i++) crash += sel(s->f[SOLES + 2 * SHAPES + i][0] > 5, R1(0.3f), R1(0));
  look(s);
  for (int l = 0; l < LANES; l++) { e->frame[l]++; e->age[l]++; }
  example(e, b);

  // How close to the coach?
  const Sim *r = &e->ref;
  const vec dp = sub(s->pos, r->pos);
  real ep = R1(0), er = R1(0), ev = R1(0), ew = R1(0), eq = R1(0), smooth = R1(0), stop = R1(0), effort = R1(0);
  for (int i = 0; i < KEYS; i++) {
    const int k = KEY[i];
    vec d = sub(sub(s->p[k], s->p[0]), sub(r->p[k], r->p[0])), v = sub(s->v[k], r->v[k]), w = sub(s->w[k], r->w[k]);
    ep += dot(d, d); ev += dot(v, v); ew += dot(w, w);
    er += 3 - (dot(s->R[k].a, r->R[k].a) + dot(s->R[k].b, r->R[k].b) + dot(s->R[k].c, r->R[k].c)); // 2 (1 - cos), about the angle squared
  }
  const float m = 1.f / KEYS;
  ep *= m; er *= m; ev *= m; ew *= m;
  const real root_rot = 3 - (dot(s->R[0].a, r->R[0].a) + dot(s->R[0].b, r->R[0].b) + dot(s->R[0].c, r->R[0].c));
  for (int j = 0; j < NJ; j++) {
    const real a = e->act[j] - e->last[j], q = s->q[j], u = s->torque[j] * (1 / TORQUE[j]);
    smooth += a * a; effort += u * u;
    stop += most(LO[j] * 1.f + 0.05f - q, R1(0)) + most(q - HI[j] + 0.05f, R1(0));
    const real x = q - r->q[j]; eq += x * x;
  }
  real part[8] = {0.7f * bell(dot(dp, dp), 0.25f), 0.5f * bell(root_rot, 0.35f), 1.2f * bell(ep, 0.12f), 0.8f * bell(er, 0.45f), 0.9f * bell(ev, 0.9f), 0.5f * bell(ew, 3.f), R1(0), R1(0)};
  for (int f = 0; f < 2; f++) { // the right foot on the floor at the right time
    real load = R1(0); for (int i = 0; i < SOLES / 2; i++) for (int k = 0; k < 4; k++) load += s->f[f * SOLES / 2 + i][k];
    part[6] += sel((load > 10) == (r->p[f ? L_RIGHT_ANKLE_ROLL : L_LEFT_ANKLE_ROLL].z < 0.045f), R1(0.2f), R1(0));
  }
  part[0] += 0.4f * bell(dp.z * dp.z, 0.06f); // knees bend and feet leave the floor as far as they should
  // Around the hit the hands have to be where the ball will be, as fast as it needs them.
  real near = R1(0), meet = R1(0);
  real one_hand = R1(0), arms = R1(0);
  for (int l = 0; l < LANES; l++) { const int on = e->ev[l] > 0 && !e->held[l]; const float *v = event(b, e->session[l], on ? e->ev[l] - 1 : 0), t = e->frame[l] * TICK; AT(near, l) = on && !e->judged[l] && fabsf(t - v[2]) < 0.07f; AT(one_hand, l) = v[0] >= SPIKE; AT(arms, l) = v[0] == PASS; }
  for (int f = 0; f < 2; f++) {
    const int hand = f ? L_RIGHT_WRIST_YAW : L_LEFT_WRIST_YAW, elbow = f ? L_RIGHT_ELBOW : L_LEFT_ELBOW;
    const vec h = sub(pick(arms > 0, s->p[elbow], s->p[hand]), pick(arms > 0, r->p[elbow], r->p[hand])), v = sub(s->v[hand], r->v[hand]);
    meet += (2 * bell(dot(h, h), 0.08f) + 1.5f * bell(dot(v, v), 1.5f)) * sel(one_hand > 0, R1(f ? 2 : 0), R1(1));
  }
  part[3] += near * meet;
  part[7] = -0.015f * smooth - 6 * stop - 0.4f * crash - 0.012f * effort;
  real sum = part[0] + part[1] + part[2] + part[3] + part[4] + part[5] + part[6] + part[7];
  const real up = s->R[0].c.z, far = dp.x * dp.x + dp.y * dp.y, high = size(dp.z);
  for (int l = 0; l < LANES; l++) {
    float reward = AT(sum, l) * TICK;
    for (int i = 0; i < 8; i++) e->part[i][l] = AT(part[i], l);
    e->part[8][l] = sqrtf(AT(far, l)); e->part[9][l] = sqrtf(AT(eq, l) / NJ);
    // The ball.
    const float t = e->frame[l] * TICK;
    if (e->ev[l] > 0 && !e->held[l]) {
      const int i = e->ev[l] - 1;
      const float *v = event(b, e->session[l], i);
      const int kind = (int)v[0];
      int good = 0, bad = 0;
      for (int k = 0; k < SHAPES; k++) if (AT(hit[k], l) > 0) { if (may(kind, k)) good = 1; else bad = 1; }
      if ((good || bad) && !e->touched[l]) { e->touched[l] = 1; if (good && !bad) reward += 0.5f; }
      if (bad && !e->judged[l]) { if (!e->fault[l]) reward -= 0.7f; e->fault[l] = 1; }
      if (e->touched[l] && !e->judged[l] && !good && !bad) { // it has left the hands: where is it going?
        const float miss = e->miss[l] = verdict(e, b, l);
        const Call c = e->call[l] = referee(e, b, l);
        e->judged[l] = 1;
        reward += 2 * c.good + (e->fault[l] ? 0.4f : 1) * (4 * expf(-miss * miss / (0.4f * 0.4f)) + 3 * expf(-miss / 0.25f) + 4 * expf(-miss / 1.5f) + 2 * fmaxf(0, 1 - miss / 8));
        e->tally[kind][0][l]++; e->tally[kind][1][l]++; e->tally[kind][2][l] += !e->fault[l]; e->tally[kind][3][l] += c.good; e->sum[kind][l] += fminf(c.miss, 5);
      }
      // Never touched, or it got stuck on the robot.
      if (!e->judged[l] && t > v[2] + (e->touched[l] ? 0.45f : 0.16f)) { e->judged[l] = 1; e->tally[kind][0][l]++; e->tally[kind][1][l] += e->touched[l]; e->sum[kind][l] += 5; }
      if (t > v[2] + 0.5f) park(e, l); // from here on it is somebody else's ball
    }
    // The next ball leaves.
    if (b->ring || e->ev[l] < b->events) {
      const float *v = event(b, e->session[l], e->ev[l]);
      if (v[0] >= 0 && t >= v[1]) { Shot x = {{v[3], v[4], v[5]}, {v[6], v[7], v[8]}, {v[9], v[10], v[11]}}; drift(&x, t - v[1]); launch(e, l, &x); e->ev[l]++; }
    }
    const int fell = AT(up, l) < 0.2f || AT(high, l) > 0.25f || AT(far, l) > 0.55f * 0.55f || AT(root_rot, l) > 0.9f || !(AT(s->pos.z, l) < 3);
    e->done[l] = fell; e->late[l] = !b->ring && !fell && e->frame[l] >= b->frames - 18;
    if (fell) reward -= 1;
    e->reward[l] = reward != reward ? -1 : reward;
  }
}
/** One tick of 20 ms. */
static void tick(Env *e, const Book *b, const float *act) {
  obey(e, b, act);
  const int fine = close_by(e);
  for (int k = 0; k < (fine ? 8 : 4); k++) go(e, fine);
  judge(e, b);
}

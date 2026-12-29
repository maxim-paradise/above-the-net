// The network: four matrices with a bent line in between. The same code runs in the trainer and in the browser.
#pragma once
#ifdef __wasm__
#include "bare.h"
#else
#include <math.h>
#include <string.h>
#endif
#ifdef __APPLE__
#include <Accelerate/Accelerate.h>
#define BLAS 1
#elif defined(BLAS)
#include <cblas.h>
#endif

#ifndef H1
#define H1 384
#define H2 256
#define H3 128
#endif
enum { LAYERS = 4 };
#define WEIGHTS(in, out) (((in) + 1) * H1 + (H1 + 1) * H2 + (H2 + 1) * H3 + (H3 + 1) * (out))
/** Layer l of a network: a matrix of `in` rows and `out` columns, then one offset per column. */
static inline int layer(const int in, const int out, int l, int *rows, int *cols) {
  const int size[LAYERS + 1] = {in, H1, H2, H3, out};
  int at = 0;
  for (int i = 0; i < l; i++) at += (size[i] + 1) * size[i + 1];
  *rows = size[l]; *cols = size[l + 1];
  return at;
}
/** x for x > 0, e^x - 1 below. */
static inline void bend(float *restrict y, int n) {
  for (int i = 0; i < n; i++) {
    float x = y[i], z = x > 0 ? 0 : x < -20 ? -20 : x;
    z *= 1.4426950408889634f;
    const int k = (int)z - 1; // z is never positive, so this is at most the floor
    const float f = (z - (float)k) * 0.6931471805599453f; // 0 < f <= 2 ln 2 would be too far: the series below is good to 1.39
    union { int i; float f; } two = {(k + 127) << 23};
    const float e = two.f * (1 + f * (1 + f * (0.5f + f * (1 / 6.f + f * (1 / 24.f + f * (1 / 120.f + f * (1 / 720.f + f * (1 / 5040.f))))))));
    y[i] = x > 0 ? x : e - 1;
  }
}
/** y = x W + b for n samples. */
static inline void through(const float *w, int in, int out, int n, const float *x, float *y) {
  const float *b = w + in * out;
  for (int i = 0; i < n; i++) memcpy(y + i * out, b, sizeof(float) * out);
#ifdef BLAS
  cblas_sgemm(CblasRowMajor, CblasNoTrans, CblasNoTrans, n, out, in, 1, x, in, w, out, 1, y, out);
#else
  for (int i = 0; i < n; i++) for (int k = 0; k < in; k++) { const float a = x[i * in + k]; const float *r = w + k * out; float *o = y + i * out; for (int j = 0; j < out; j++) o[j] += a * r[j]; }
#endif
}
/** All layers. `h[l]` receives the output of layer l, so the way back can use them. */
static inline void think(const float *w, int in, int out, int n, const float *x, float *h[LAYERS]) {
  for (int l = 0; l < LAYERS; l++) {
    int r, c;
    const int at = layer(in, out, l, &r, &c);
    through(w + at, r, c, n, l ? h[l - 1] : x, h[l]);
    if (l < LAYERS - 1) bend(h[l], n * c);
  }
}

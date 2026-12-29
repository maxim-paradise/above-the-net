// A page has no C library. This is all of it that the lab needs.
#pragma once
#include <stddef.h>
#include <stdint.h>
#define sqrtf __builtin_sqrtf
#define fabsf __builtin_fabsf
#define floorf __builtin_floorf
static inline float fminf(float a, float b) { return a < b ? a : b; }
static inline float fmaxf(float a, float b) { return a > b ? a : b; }
static inline float expf(float x) {
  x = (x < -80 ? -80 : x > 80 ? 80 : x) * 1.4426950408889634f;
  const float k = floorf(x), f = (x - k) * 0.6931471805599453f;
  union { int i; float f; } two = {((int)k + 127) << 23};
  return two.f * (1 + f * (1 + f * (0.5f + f * (1 / 6.f + f * (1 / 24.f + f * (1 / 120.f + f * (1 / 720.f)))))));
}
static inline float ldexpf(float x, int n) { union { int i; float f; } two = {(n + 127) << 23}; return x * two.f; }
void *memcpy(void *restrict to, const void *restrict from, size_t n);
void *memset(void *to, int c, size_t n);

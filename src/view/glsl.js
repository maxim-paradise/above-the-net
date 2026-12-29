// Light, shared by every shader. The sun is a disc behind five windows, so its light is known in closed
// form: follow the ray back to the wall and ask how much of the disc is seen between frames and railings.
import gym from '../../gym/gym.json';

const { room } = gym, { window: w, gallery } = room;
const f = (x) => { const s = String(+x.toFixed(5)); return s.includes('.') ? s : s + '.'; };
export const ROOM = room;

export const LIGHT = /* glsl */ `
#define PI 3.14159265
#define sat(x) clamp(x, 0., 1.)
uniform vec3 uEye, uSun, uSunColor;     // camera, direction to the sun, light on a surface that faces it
uniform vec3 uSkyLow, uSkyHigh, uGlow;  // the evening outside
uniform vec4 uAir;                      // time, clouds, stars, haze
uniform sampler2D uNoise;
uniform highp sampler2DShadow uShadow;
uniform highp sampler2D uShadowZ;
uniform mat4 uShadowMat;
uniform vec3 uShadowSize;               // texel, metres per unit of uv, metres per unit of depth

float hash(float n) { return fract(sin(n) * 43758.5453); }
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }

/** Part of the interval of width s around x that lies in [a, b]. */
float cover(float x, float a, float b, float s) { return sat((min(x + s * .5, b) - max(x - s * .5, a)) / s); }
float bars(float x, float pitch, float r, float s) { return cover(abs(mod(x + pitch * .5, pitch) - pitch * .5), -r, r, s); }

/** How much of the sun the windows let through to p. s: width over which the answer is averaged. */
float sunbeam(vec3 p, float s) {
  if (uSun.y < .02 || uSun.z < .01) return 0.;
  float t = max((${f(room.y)} - p.y) / uSun.y, 0.), k = max(s, t * .0095);
  vec2 a = p.xz + uSun.xz * t, b = a + uSun.xz * (.25 / uSun.y);
  float c = clamp(floor((a.x + 10.) / 4.), 0., 4.) * 4. - 8.;
  a.x -= c; b.x -= c;
  float v = cover(a.x, ${f(-w.half)}, ${f(w.half)}, k) * cover(a.y, ${f(w.lo)}, ${f(w.hi)}, k)
    * cover(b.x, ${f(0.035 - w.half)}, ${f(w.half - 0.035)}, k) * cover(b.y, ${f(w.lo + 0.05)}, ${f(w.hi - 0.05)}, k);
  if (v <= 0.) return 0.;
  v *= 1. - bars(b.x, ${f(w.half / 2)}, .026, k);
  v *= 1. - cover(b.y, ${f(w.lo + (w.hi - w.lo) * 0.66 - 0.03)}, ${f(w.lo + (w.hi - w.lo) * 0.66 + 0.03)}, k);
  float g = (${f(room.y - gallery.deep + 0.03)} - p.y) / uSun.y;
  if (g > 0.) { // the gallery in front of the windows: slab, railing, banner
    vec2 r = p.xz + uSun.xz * g;
    float q = max(s, g * .0095);
    v *= 1. - cover(r.y, -9., ${f(gallery.z + gallery.thick + 0.06)}, q);
    v *= 1. - max(cover(r.y, ${f(gallery.rail - 0.028)}, ${f(gallery.rail + 0.028)}, q), max(cover(r.y, 3.767, 3.793, q), cover(r.y, 3.537, 3.563, q)));
    v *= 1. - bars(r.x + ${f(room.x - 0.1)}, .98, .018, q) * cover(r.y, 3.2, ${f(gallery.rail)}, q);
    v *= 1. - cover(r.x, -3.6, 3.6, q) * cover(r.y, 3.2, 3.98, q);
  }
  return v;
}

vec3 shadowAt(vec3 p) { return (uShadowMat * vec4(p, 1.)).xyz; }
bool outsideMap(vec3 q) { return any(lessThan(q.xy, vec2(.002))) || any(greaterThan(q.xy, vec2(.998))) || q.z > 1.; }
/** One lookup, for air. */
float shadowTap(vec3 p) {
  vec3 q = shadowAt(p);
  return outsideMap(q) ? 1. : texture(uShadow, vec3(q.xy, q.z - .0015));
}
/** Small fixed blur, for things that move. */
float shadowNear(vec3 p, vec3 n) {
  vec3 q = shadowAt(p + n * .012);
  if (outsideMap(q)) return 1.;
  q.z -= .0011;
  float t = uShadowSize.x * 1.1, s = texture(uShadow, q) * 2.;
  s += texture(uShadow, q + vec3(t, t * .4, 0.)) + texture(uShadow, q + vec3(-t, -t * .4, 0.));
  s += texture(uShadow, q + vec3(-t * .4, t, 0.)) + texture(uShadow, q + vec3(t * .4, -t, 0.));
  return s / 6.;
}
/** Sharp where things touch the floor, softer the further the shadow has travelled. */
float shadowSoft(vec3 p) {
  vec3 q = shadowAt(p);
  if (outsideMap(q)) return 1.;
  float z = q.z - .0009, sum = 0., n = 0., wide = .075 / uShadowSize.y;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 2.399963, r = sqrt((float(i) + .5) / 8.);
    float d = texture(uShadowZ, q.xy + vec2(cos(a), sin(a)) * r * wide).r;
    if (d < z) { sum += d; n++; }
  }
  if (n < .5) return 1.;
  float far = (z - sum / n) * uShadowSize.z;
  float r = clamp(far * .0055 / uShadowSize.y, uShadowSize.x * .9, wide), s = 0.;
  for (int i = 0; i < 16; i++) {
    float a = float(i) * 2.399963 + .5, k = sqrt((float(i) + .5) / 16.) * r;
    s += texture(uShadow, vec3(q.xy + vec2(cos(a), sin(a)) * k, z));
  }
  return s / 16.;
}

/** The sky outside, seen in direction d. */
vec3 sky(vec3 d) {
  float up = sat(d.z), s = max(dot(d, uSun), 0.);
  vec3 c = mix(uSkyLow, uSkyHigh, pow(up, .62));
  c += uGlow * (.10 * pow(s, 5.) + .32 * pow(s, 32.) + 1.6 * pow(s, 420.));
  vec2 q = d.xy / (d.z + .16);
  float n = texture(uNoise, q * .021 + uAir.x * .0006).r * .62 + texture(uNoise, q * .064 - uAir.x * .0004).b * .38;
  float m = smoothstep(.50, .74, n) * uAir.y;
  vec3 lit = mix(uSkyLow * 1.15, uGlow * .34, .25 + .6 * pow(s, 3.));
  c = mix(c, lit + uSkyHigh * .12, m * smoothstep(.02, .3, d.z) * .75);
  if (uAir.z > 0.) { // first stars
    vec2 g = d.xy / (d.z + .5) * 130., i = floor(g);
    float h = hash(i), r = length(g - i - .5 - .3 * vec2(hash(i + 7.) - .5, hash(i + 19.) - .5));
    c += uAir.z * step(.972, h) * smoothstep(.17, .05, r) * (.4 + 40. * (h - .972)) * smoothstep(.1, .5, d.z);
  }
  // Cedars and a power line behind the school.
  float a = atan(d.x, d.y), e = d.z / max(length(d.xy), 1e-3);
  float t = .19 + .075 * texture(uNoise, vec2(a * .42, .13)).r + .10 * abs(fract(a * 5.3 + 3. * texture(uNoise, vec2(a * .21, .7)).r) - .5) + .02 * texture(uNoise, vec2(a * 3.1, .4)).g;
  float shade = smoothstep(t + .006, t - .006, e);
  float wire = max(1. - abs(e - (.375 + .02 * cos(a * 6.))) * 900., 1. - abs(e - (.405 + .02 * cos(a * 6.))) * 900.);
  shade = max(shade, sat(wire) * .8);
  return mix(c, uSkyLow * vec3(.055, .06, .07) + uGlow * .004, shade);
}
`;

/** Reflections and soft light from the room, taken from a small cube picture of it. */
export const ENV = /* glsl */ `
uniform samplerCube uEnv;
uniform vec3 uProbe; // where the picture was taken
vec3 intoRoom(vec3 p, vec3 d) { // walls are close: correct for the place it is seen from
  vec3 a = (vec3(${f(room.x)}, ${f(room.y)}, 7.4) - p) / d, b = (vec3(${f(-room.x)}, ${f(-room.y)}, 0.) - p) / d;
  vec3 m = max(a, b);
  return p + d * min(m.x, min(m.y, m.z)) - uProbe;
}
vec3 envLight(vec3 n) { return textureLod(uEnv, n, 5.).rgb * .6 + textureLod(uEnv, n, 6.).rgb * .4; }
vec3 envGloss(vec3 p, vec3 r, float rough) { return textureLod(uEnv, intoRoom(p, r + 1e-4), sqrt(rough) * 6.2).rgb; }
/** Split-sum approximation by Karis. */
vec2 envBrdf(float rough, float nv) {
  vec4 r = rough * vec4(-1., -.0275, -.572, .022) + vec4(1., .0425, 1.04, -.04);
  float a = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
  return vec2(-1.04, 1.04) * a + r.zw;
}
vec3 ggx(vec3 n, vec3 v, vec3 l, float rough, vec3 f0) {
  vec3 h = normalize(v + l);
  float a = rough * rough, a2 = a * a, nh = sat(dot(n, h)), nl = sat(dot(n, l)), nv = max(dot(n, v), .03), vh = sat(dot(v, h));
  float d = nh * nh * (a2 - 1.) + 1.;
  return (f0 + (1. - f0) * pow(1. - vh, 5.)) * (a2 / (PI * d * d)) * (.5 / mix(2. * nl * nv, nl + nv, a)) * nl;
}
`;

// Eight robots, their balls and a net, lit by the same evening as the room around them.
import gym from '../../gym/gym.json';
import meta from '../../model/g1.json';
import { LINKS, L_FOOT, R_FOOT, PELVIS, TORSO } from '../rig.js';
import { NET, NET_DEEP, R, WIDE } from '../match/court.js';
import { Vec } from './gl.js';
import { BONES, Crew } from './robots.js';
import { ENV, LIGHT } from './glsl.js';
import { SEES } from './stage.js';
import { digits } from './textures.js';

/** Two triangles, without any data. */
export const QUAD = 'const vec2 QUAD[6] = vec2[6](vec2(-1., -1.), vec2(1., -1.), vec2(1., 1.), vec2(-1., -1.), vec2(1., 1.), vec2(-1., 1.));\n';
const f = (x) => { const s = String(+x.toFixed(5)); return s.includes('.') ? s : s + '.'; };
const LUMPS = [[L_FOOT, 0.09, 0.035, 0.02], [R_FOOT, 0.09, 0.035, 0.02], [4, 0.075, 0, 0], [10, 0.075, 0, 0], [PELVIS, 0.15, 0, 0], [TORSO, 0.2, 0, 0.18]];
export const TEAM = [new Vec(0.86, 0.165, 0.03), new Vec(0.012, 0.095, 0.52)]; // linear: vermilion, cobalt

const ROBOT_V = BONES + /* glsl */ `
out vec3 vP, vN, vLocal;
out float vAO;
flat out ivec3 vTag; // link, kind, robot
void main() {
  fetchBone();
  vP = boneR * boneP + boneT;
  vN = boneR * aN.xyz;
  vLocal = boneP;
  vAO = aN.w;
  vTag = ivec3(aP.w & 31, aP.w >> 5, bot);
  gl_Position = uCam * vec4(vP, 1.);
}`;

const ROBOT_F = /* glsl */ `
in vec3 vP, vN, vLocal;
in float vAO;
flat in ivec3 vTag;
uniform sampler2D uWho; // two texels per robot: team, number, sunlit floor nearby, glow; lids, gaze x, gaze y, mood
uniform vec3 uTeam[2];
uniform vec3 uLamp;
uniform sampler2D uDigits, uFeet;
float digit(vec2 q, float n) { // q in 0..1 inside one glyph
  if (any(lessThan(q, vec2(0.))) || any(greaterThan(q, vec2(1.)))) return 0.;
  return texture(uDigits, vec2((n + .1 + q.x * .8) / 10., q.y)).r;
}
float number(vec2 q, float n) { // centred, height 1
  if (n > 9.5) { float a = floor(n / 10.); return max(digit(q / vec2(.62, 1.) + vec2(1.02, .5), a), digit(q / vec2(.62, 1.) + vec2(-.02, .5), n - a * 10.)); }
  return digit(q / vec2(.66, 1.) + .5, n);
}
float band(float x, float a, float b, float s) { return smoothstep(a - s, a + s, x) - smoothstep(b - s, b + s, x); }
void main() {
  vec4 vId = texelFetch(uWho, ivec2(0, vTag.z), 0);
  vec3 n = normalize(vN), v = normalize(uEye - vP), q = vLocal, team = uTeam[int(vId.x + .5)];
  if (dot(n, v) < 0.) n = -n;
  int kind = vTag.y, link = vTag.x;
  float s = length(fwidth(q)) * .6 + 1e-4;
  vec3 white = vec3(.80, .785, .75), ink = vec3(.022, .023, .027);
  vec3 albedo = white, glow = vec3(0.);
  float rough = .36, gloss = .04, coat = 0.;
  if (kind == 0) { // white shells, with a stripe in the team colour on shins, thighs and forearms
    if (link == 4 || link == 10) { // knee pads
      float pad = band(q.z, -.062, .034, s) * smoothstep(-.004, .012, q.x);
      albedo = mix(albedo, ink * 1.6, pad); rough = mix(rough, .75, pad);
      albedo = mix(albedo, team, band(q.z, -.205, -.190, s));
    }
    if (link == 3 || link == 9) albedo = mix(albedo, team, band(q.z, -.02, .0, s) );
    if (link == 19 || link == 26) albedo = mix(albedo, team, band(q.x, .055, .067, s));
  } else if (kind == 1) { albedo = ink * 1.5; rough = .42; }
  else if (kind == 2) { // the jersey
    albedo = team; rough = .46;
    float back = step(q.x, 0.), m = back > .5 ? number(vec2(-q.y, q.z - .185) / .165, vId.y) : number(vec2(q.y, q.z - .155) / .085, vId.y);
    albedo = mix(albedo, vec3(.86, .83, .76), m);
    float hem = band(q.z, .035, .043, s) + band(q.z, .052, .056, s);
    albedo = mix(albedo, vec3(.86, .83, .76), hem * .9);
  } else if (kind == 3) { albedo = ink * 1.2; rough = .3; }
  else if (kind == 4) { albedo = ink * 1.9; rough = .6; }
  else if (kind == 5) { // shoes: gum soles, white upper, team heel
    albedo = mix(vec3(.45, .22, .09), white * .95, smoothstep(-.027, -.025, q.z));
    albedo = mix(albedo, team, smoothstep(-.012, -.016, q.x) * step(-.025, q.z));
    rough = .55;
  } else if (kind == 6) { albedo = team; rough = .7; }
  else { // visor: a dark mirror with two lights behind it
    vec4 vFace = texelFetch(uWho, ivec2(1, vTag.z), 0);
    albedo = vec3(.006); rough = .07; coat = 1.;
    vec2 e = vec2(q.y, q.z - .428) - vFace.yz * vec2(.012, .010);
    float blink = max(vFace.x, .04), mood = vFace.w, d = 1.;
    for (float k = -1.; k < 2.; k += 2.) {
      vec2 w = e - vec2(k * .0275, 0.);
      w.y += mood < 0. ? -mood * .5 * w.x * k : mood * w.x * w.x * 42.; // sad slopes, happy arches
      vec2 h = vec2(.0085 + .003 * max(mood, 0.), .0175 * blink * (1. - .72 * max(mood, 0.)));
      vec2 r = max(abs(w) - h, 0.);
      d = min(d, length(r) - .0055);
    }
    float on = smoothstep(.0012 + s * .5, -.0012 - s * .5, d);
    glow = mix(vec3(1., .93, .80), vec3(.80, .93, 1.), vId.x) * (on * 5.5 + .035 / (1. + max(d, 0.) * 260.)) * (1. + vId.w);
    glow *= step(.30, q.z);
  }
  float ao = mix(.28, 1., vAO);
  float nl = dot(n, uSun), nv = max(dot(n, v), .02), sun = 0.;
  if (nl > 0.) { sun = sunbeam(vP, .015); if (sun > 0.) sun *= shadowNear(vP, n); }
  // Soft light: the room as a whole, the sunny boards around the feet, the lamps above.
  vec3 soft = envLight(n);
  float low = exp(-max(vP.z, 0.) * 1.5);
  soft *= mix(1., .55, low * sat(.5 - n.z * .5));
  soft += uSunColor * vec3(.60, .40, .22) * vId.z * uSun.z * .11 * (.5 - .5 * n.z) * (.35 + .65 * low);
  soft += uLamp * .20 * pow(sat(.5 + .5 * n.z), 1.5);
  vec3 f0 = vec3(gloss);
  vec3 col = albedo * (soft * ao * 1.4 + uSunColor * (sun * max(nl, 0.) / PI)) + glow;
  vec2 b = envBrdf(rough, nv);
  vec3 r = reflect(-v, n);
  col += envGloss(vP, r, rough) * (f0 * b.x + b.y) * ao * (coat > .5 ? 1.5 : 1.);
  if (sun > 0.) col += uSunColor * sun * ggx(n, v, uSun, max(rough, .12), f0);
  outColor = vec4(min(col, 24.), vP.z / 9.);
}`;

const BALL_V = /* glsl */ `
layout(location = 0) in vec3 aP;
uniform vec4 uAt[12], uTurn[12], uFlat[12];
uniform mat4 uCam;
out vec3 vP, vN, vLocal;
vec3 spin(vec4 q, vec3 v) { return v + 2. * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void main() {
  int i = gl_InstanceID;
  vLocal = aP;
  vN = spin(uTurn[i], aP);
  // Under a push the near side goes flat, the rest bulges, and the ball moves in by as much as its skin gives.
  vec3 to = uFlat[i].xyz, p = vN;
  float deep = uFlat[i].w, h = dot(vN, to), low = deep - 1.;
  p = (vN - to * h) * (1. + .32 * deep) + to * (max(h, low) - deep);
  vN = normalize(mix(vN, -to, smoothstep(-.03, .1, low - h) * step(1e-4, deep)));
  vP = uAt[i].xyz + p * uAt[i].w;
  gl_Position = uCam * vec4(vP, 1.);
}`;
const BALL_F = /* glsl */ `
in vec3 vP, vN, vLocal;
uniform vec3 uLamp;
void main() {
  vec3 d = normalize(vLocal), a = abs(d), n = normalize(vN), v = normalize(uEye - vP);
  // Six groups of three parallel strips, turned a quarter from face to face.
  vec3 k; // across the strips, along them, main axis
  if (a.x >= a.y && a.x >= a.z) k = vec3(d.y, d.z, d.x); else if (a.y >= a.z) k = vec3(d.z, d.x, d.y); else k = vec3(d.x, d.y, d.z);
  vec2 q = atan(k.xy / abs(k.z)) * 1.2732395;
  float s = fwidth(q.x) + fwidth(q.y);
  s = min(s, .08);
  float strip = abs(q.x), seam = min(abs(strip - .3333), min(1. - abs(q.x), 1. - abs(q.y)));
  vec3 cream = vec3(.84, .80, .70), pine = vec3(.012, .19, .135), red = vec3(.62, .045, .03);
  vec3 albedo = strip < .3333 ? cream : (k.z > 0. ? pine : cream);
  if (strip < .3333 && k.z < 0.) albedo = red;
  albedo = mix(vec3(.05, .05, .045), albedo, smoothstep(.012, .03 + s, seam));
  float ao = 1., nl = dot(n, uSun), nv = max(dot(n, v), .02), sun = 0.;
  if (nl > 0.) { sun = sunbeam(vP, .015); if (sun > 0.) sun *= shadowNear(vP, n); }
  vec3 soft = envLight(n) * 1.35 + uLamp * .20 * pow(sat(.5 + .5 * n.z), 1.5);
  vec3 col = albedo * (soft + uSunColor * (sun * max(nl, 0.) / PI));
  vec2 b = envBrdf(.45, nv);
  col += envGloss(vP, reflect(-v, n), .45) * (.04 * b.x + b.y);
  if (sun > 0.) col += uSunColor * sun * ggx(n, v, uSun, .45, vec3(.04));
  outColor = vec4(min(col, 24.), vP.z / 9.);
}`;

const NET_V = /* glsl */ `
layout(location = 0) in vec2 aAt;
layout(location = 1) in float aPush;
layout(location = 2) in vec2 aSlope;
uniform mat4 uCam;
out vec3 vP, vN;
out vec2 vAt;
void main() {
  vP = vec3(aPush, aAt);
  vAt = aAt;
  vN = normalize(vec3(1., -aSlope));
  gl_Position = uCam * vec4(vP, 1.);
}`;
const NET_F = /* glsl */ `
in vec3 vP, vN;
in vec2 vAt;
uniform vec3 uLamp;
void main() {
  vec2 q = vAt, s = max(fwidth(q), vec2(.0006));
  float top = cover(q.y, ${f(NET - 0.045)}, ${f(NET + 0.02)}, s.y), low = cover(q.y, ${f(NET - NET_DEEP)}, ${f(NET - NET_DEEP + 0.022)}, s.y);
  float edge = cover(abs(q.x), ${f(WIDE - 0.025)}, ${f(WIDE + 0.025)}, s.x);
  float cord = max(bars(q.x, .1, .0016, s.x), bars(q.y - ${f(NET)}, .1, .0016, s.y));
  float knot = bars(q.x, .1, .004, s.x) * bars(q.y - ${f(NET)}, .1, .004, s.y);
  float cloth = max(top, max(edge, low * .8)), a = max(cloth, max(cord, knot));
  if (a < .01) discard;
  vec3 v = normalize(uEye - vP), n = normalize(vN);
  if (dot(n, v) < 0.) n = -n;
  vec3 albedo = mix(vec3(.03, .03, .032), vec3(.82, .79, .72) * (.9 + .1 * texture(uNoise, q * 6.).g), cloth);
  albedo *= 1. - .35 * top * cover(abs(q.y - ${f(NET - 0.0125)}), .024, .028, s.y); // stitching
  float sun = sunbeam(vP, .015);
  if (sun > 0.) sun *= shadowNear(vP, n * sign(dot(n, uSun)));
  float nl = dot(n, uSun), lit = nl > 0. ? nl : -nl * .45; // canvas glows when the sun is behind it
  vec3 soft = (envLight(n) + envLight(-n)) * .5 + uLamp * .11;
  vec3 col = albedo * (soft * 1.1 + uSunColor * sun * lit / PI);
  outColor = vec4(min(col, 24.), a);
}`;
const ROD_F = /* glsl */ `
in vec3 vP, vN;
uniform vec3 uLamp;
void main() {
  vec3 n = normalize(vN), v = normalize(uEye - vP);
  float k = mod(floor((vP.z - ${f(NET)}) / .1 + 100.), 2.);
  vec3 albedo = mix(vec3(.82, .79, .72), vec3(.70, .03, .02), k);
  float nl = max(dot(n, uSun), 0.), sun = nl > 0. ? sunbeam(vP, .015) * shadowNear(vP, n) : 0.;
  vec3 col = albedo * (envLight(n) + uLamp * .1 + uSunColor * sun * nl / PI) + envGloss(vP, reflect(-v, n), .3) * .04;
  outColor = vec4(min(col, 24.), vP.z / 9.);
}`;

/** The net is a membrane under tension: it bulges where something pushes and rings afterwards. */
class Net {
  constructor(gl, uniforms) {
    const NY = (this.ny = 61), NZ = (this.nz = 8), W = 3.02, n = NY * NZ;
    this.w = W;
    this.x = new Float32Array(n); this.v = new Float32Array(n);
    const p = new Float32Array(n * 2), I = [];
    for (let j = 0; j < NZ; j++) for (let i = 0; i < NY; i++) p.set([-W + (2 * W * i) / (NY - 1), NET - NET_DEEP + ((NET_DEEP + 0.02) * j) / (NZ - 1)], (j * NY + i) * 2);
    for (let j = 0; j < NZ - 1; j++) for (let i = 0; i < NY - 1; i++) { const a = j * NY + i; I.push(a, a + 1, a + NY, a + 1, a + NY + 1, a + NY); }
    this.slope = new Float32Array(n * 2);
    this.geometry = gl.geometry({ index: Uint16Array.from(I), buffers: [{ data: p, at: [[0, 2, 'FLOAT']] }, { data: this.x, live: true, at: [[1, 1, 'FLOAT']] }, { data: this.slope, live: true, at: [[2, 2, 'FLOAT']] }] });
    this.mesh = { geometry: this.geometry, program: gl.program(NET_V, LIGHT + ENV + NET_F), uniforms, blend: 'mix', write: false, cull: false, order: 10, sees: SEES.camera | SEES.mirror };
    this.energy = 0;
  }
  /** Something hit the net at (y, z) with speed s along x. */
  hit(y, z, s, wide = 0.2) {
    const { ny, nz, v, w } = this;
    for (let j = 0; j < nz; j++) for (let i = 0; i < ny; i++) {
      const dy = -w + (2 * w * i) / (ny - 1) - y, dz = NET - NET_DEEP + (NET_DEEP * j) / (nz - 1) - z;
      v[j * ny + i] += s * Math.exp(-(dy * dy + dz * dz) / (wide * wide));
    }
    this.energy = 1;
  }
  update(dt, balls) {
    const { ny, nz, x, v, w } = this;
    if (dt <= 0) return;
    let busy = false;
    for (const b of balls) if (Math.abs(b[0]) < R * 1.6 && b[2] < NET + R && b[2] > NET - NET_DEEP - R && Math.abs(b[1]) < w) busy = true;
    if (this.energy < 1e-5 && !busy) return;
    const h = Math.min(dt, 1 / 30) / 4, hy = (2 * w) / (ny - 1), hz = NET_DEEP / (nz - 1);
    let e = 0;
    for (let k = 0; k < 4; k++) {
      for (let j = 0; j < nz; j++) for (let i = 1; i < ny - 1; i++) {
        const a = j * ny + i, up = j < nz - 1 ? x[a + ny] : x[a], dn = j ? x[a - ny] : x[a];
        const rope = j === nz - 1 ? 34 : j === 0 ? 14 : 5; // the cables are much tighter than the mesh
        const ax = rope * ((x[a - 1] + x[a + 1] - 2 * x[a]) / (hy * hy)) + 5 * ((up + dn - 2 * x[a]) / (hz * hz)) - (j === nz - 1 ? 260 : 26) * x[a] - 3.2 * v[a];
        v[a] += ax * h;
      }
      for (let a = 0; a < x.length; a++) { x[a] += v[a] * h; e += v[a] * v[a] + x[a] * x[a] * 20; }
      for (const b of balls) if (Math.abs(b[0]) < 0.5 && b[2] < NET + R && b[2] > NET - NET_DEEP - R) for (let j = 0; j < nz; j++) for (let i = 1; i < ny - 1; i++) {
        const dy = -w + i * hy - b[1], dz = NET - NET_DEEP + j * hz - b[2], r = R * R - dy * dy - dz * dz, a = j * ny + i;
        if (r <= 0) continue;
        const s = Math.sign(b[0] - x[a]) || 1, lim = b[0] - s * Math.sqrt(r); // keep the cords on their side of the ball
        if ((x[a] - lim) * s > 0 && Math.abs(x[a] - lim) < 0.12) { v[a] = (lim - x[a]) * 30; x[a] = lim; }
      }
    }
    this.energy = e / x.length;
    const s = this.slope;
    for (let j = 0; j < nz; j++) for (let i = 0; i < ny; i++) {
      const a = j * ny + i;
      s[a * 2] = (x[j * ny + Math.min(ny - 1, i + 1)] - x[j * ny + Math.max(0, i - 1)]) / (2 * hy);
      s[a * 2 + 1] = (x[Math.min(nz - 1, j + 1) * ny + i] - x[Math.max(0, j - 1) * ny + i]) / (2 * hz);
    }
    this.geometry.send(1, 2);
  }
}

/** Shade that bodies leave on the boards below them: each quad sums a few spheres. */
const SHADE_V = QUAD + /* glsl */ `
uniform sampler2D uLumps;
uniform mat4 uCam;
out vec2 vXY;
flat out int vRow;
void main() {
  vRow = gl_InstanceID;
  vec4 c = texelFetch(uLumps, ivec2(6, vRow), 0);
  vXY = c.xy + QUAD[gl_VertexID] * c.z;
  gl_Position = uCam * vec4(vXY, 0., 1.);
}`;
const SHADE_F = /* glsl */ `
uniform sampler2D uLumps;
in vec2 vXY;
flat in int vRow;
void main() {
  float open = 1.;
  for (int i = 0; i < 6; i++) {
    vec4 s = texelFetch(uLumps, ivec2(i, vRow), 0);
    if (s.w <= 0.) continue;
    float h = max(s.z, .02), d2 = dot(vXY - s.xy, vXY - s.xy) + h * h;
    open *= 1. - min(s.w * s.w * h / (d2 * sqrt(d2)), .82);
  }
  outColor = vec4(vec3(open), 1.);
}`;

const DUST_V = /* glsl */ `
layout(location = 0) in vec4 aSeed;
uniform mat4 uCam;
uniform float uPixels, uDustTime;
uniform vec4 uGust; // a puff of air: position, strength
out float vLit;
void main() {
  vec3 q = aSeed.xyz, box = vec3(16., 11., 4.6);
  q += vec3(.013, -.006, -.0035) * uDustTime * (.5 + aSeed.w) + .02 * sin(vec3(1.3, 1.7, 1.1) * uDustTime * (.12 + .1 * aSeed.w) + aSeed.wxy * 40.);
  vec3 p = (fract(q) - .5) * box + vec3(0., 0., 2.35);
  vec3 g = p - uGust.xyz;
  p += normalize(g + 1e-3) * uGust.w * exp(-dot(g, g) * 1.1);
  float l = sunbeam(p, .03);
  if (l > 0.) l *= shadowTap(p);
  float d = length(uEye - p);
  vLit = l * smoothstep(.5, 1.6, d) * (.35 + .65 * aSeed.w);
  gl_Position = uCam * vec4(p, 1.);
  gl_PointSize = clamp(uPixels * (.0035 + .004 * aSeed.w) / d, 1.2, 9.);
  if (vLit < .01) gl_Position = vec4(2., 2., 2., 1.);
}`;
const DUST_F = /* glsl */ `
in float vLit;
void main() {
  float r = length(gl_PointCoord - .5) * 2.;
  outColor = vec4(uSunColor * (vLit * .055 * smoothstep(1., .2, r)), 0.);
}`;

/** A ball with evenly spread corners: every face of an icosahedron cut into n x n and blown up. */
function sphere(n = 13) {
  const g = (1 + Math.sqrt(5)) / 2, V = [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]];
  const F = [0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1], P = [], I = [];
  for (let f = 0; f < 60; f += 3) {
    const [a, b, c] = [V[F[f]], V[F[f + 1]], V[F[f + 2]]], at = P.length / 3, row = (i) => at + i * (n + 1) - (i * (i - 1)) / 2;
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) { const p = a.map((x, k) => (x * (n - i - j) + b[k] * j + c[k] * i) / n), l = Math.hypot(...p); P.push(...p.map((x) => x / l)); }
    for (let i = 0; i < n; i++) for (let j = 0; j < n - i; j++) { I.push(row(i) + j, row(i) + j + 1, row(i + 1) + j); if (j < n - i - 1) I.push(row(i) + j + 1, row(i + 1) + j + 1, row(i + 1) + j); }
  }
  return { index: Uint16Array.from(I), buffers: [{ data: Float32Array.from(P), at: [[0, 3, 'FLOAT']] }] };
}
/** The two antennas. */
function rods(r = 0.006, tall = 1.12, n = 8) {
  const P = [], N = [], I = [];
  for (const s of [1, -1]) for (let i = 0; i <= n; i++) {
    const a = (i / n) * 2 * Math.PI, x = Math.cos(a), y = Math.sin(a), k = P.length / 3;
    for (const z of [0, tall]) { P.push(r * x, s * (WIDE + 0.02) + r * y, NET - NET_DEEP + z); N.push(x, y, 0); }
    if (i < n) I.push(k, k + 2, k + 1, k + 2, k + 3, k + 1);
  }
  return { index: Uint16Array.from(I), buffers: [{ data: Float32Array.from(P), at: [[0, 3, 'FLOAT']] }, { data: Float32Array.from(N), at: [[1, 3, 'FLOAT']] }] };
}

const BALLS = 12; // the match needs three, the lab more

export class Actors {
  constructor(world, count = 8) {
    const { gl, shared, shadows, marks, quality } = world, box = (value) => ({ value });
    this.world = world;
    this.count = count;
    this.crew = new Crew(gl, meta, count);
    this.who = new Float32Array(count * 2 * 4);
    this.whoTexture = gl.texture({ w: 2, h: count, format: 'rgba32', filter: 'near', data: this.who });
    this.lumps = new Float32Array((count + BALLS) * 7 * 4);
    this.lumpTexture = gl.texture({ w: 7, h: count + BALLS, format: 'rgba32', filter: 'near', data: this.lumps });
    const uniforms = (this.uniforms = { ...this.crew.uniforms, ...shared, uWho: box(this.whoTexture), uTeam: box(TEAM), uDigits: box(null) });
    const paint = gl.program(ROBOT_V, LIGHT + ENV + ROBOT_F), dark = gl.program(BONES + 'void main() { fetchBone(); gl_Position = uCam * vec4(boneR * boneP + boneT, 1.); }', 'void main() {}');
    const robots = (program, more) => ({ program, uniforms: { ...uniforms, uBots: box(Int32Array.from(this.crew.all)) }, copies: count, cull: false, ...more });
    this.near = robots(paint, { sees: SEES.camera, order: -3 });
    this.far = robots(paint, { sees: SEES.camera, order: -2 });
    this.image = robots(paint, { sees: SEES.mirror, order: -2 });
    this.shadow = robots(dark, { offset: true });

    // Balls.
    const ball = gl.geometry(sphere());
    this.at = Array.from({ length: BALLS }, () => new Vec(0, 0, -5, R));
    this.turn = Array.from({ length: BALLS }, () => new Vec(0, 0, 0, 1));
    this.flat = Array.from({ length: BALLS }, () => new Vec(0, 0, 1, 0));
    const balls = { ...shared, uAt: box(this.at), uTurn: box(this.turn), uFlat: box(this.flat) };
    world.add({ geometry: ball, copies: BALLS, program: gl.program(BALL_V, LIGHT + ENV + BALL_F), uniforms: balls, sees: SEES.camera | SEES.mirror, order: -1 });
    shadows.push({ geometry: ball, copies: BALLS, program: gl.program(BALL_V, 'void main() {}'), uniforms: balls, offset: true });

    // Net, its cable for the shadow map, antennas.
    this.net = new Net(gl, shared);
    const k = 32767 / gym.size, tape = [];
    for (let i = 0; i < 8; i++) tape.push((i & 1 ? 0.006 : -0.006) * k, (i & 2 ? 3.05 : -3.05) * k, (NET - 0.012 + (i & 4 ? 0.03 : -0.03)) * k, 0);
    shadows.push({ ...world.stage.casters, geometry: gl.geometry({ index: Uint16Array.of(0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5), buffers: [{ data: Int16Array.from(tape), at: [[0, 4, 'SHORT', 0, 'int']] }] }) });
    world.add(this.net.mesh, { geometry: gl.geometry(rods()), program: gl.program('layout(location = 0) in vec3 aP; layout(location = 1) in vec3 aN; uniform mat4 uCam; out vec3 vP, vN; void main() { vP = aP; vN = aN; gl_Position = uCam * vec4(vP, 1.); }', LIGHT + ENV + ROD_F), uniforms: shared, sees: SEES.camera | SEES.mirror, order: -1 });

    // Shade on the floor.
    marks.push({ geometry: gl.nothing, range: [0, 6], copies: count + BALLS, program: gl.program(SHADE_V, SHADE_F), uniforms: { uLumps: box(this.lumpTexture) }, blend: 'shade', test: false, write: false });

    // Dust in the sun.
    const dust = gl.geometry({ buffers: [{ data: Float32Array.from({ length: quality.dust * 4 }, () => Math.random()), at: [[0, 4, 'FLOAT']] }] });
    this.dust = { geometry: dust, points: true, range: [0, quality.dust], program: gl.program(LIGHT + DUST_V, LIGHT + DUST_F), uniforms: { ...shared, uPixels: box(900), uDustTime: box(0), uGust: box(new Vec()) }, blend: 'add', write: false, sees: SEES.camera, order: 20 };
    world.add(this.dust);
  }
  /** The models have arrived: `at` tells where each level of detail starts in its file. */
  load(files) {
    const { world, crew } = this, [near, far] = world.quality.lods, made = [];
    const level = (i) => (made[i] ??= crew.level(meta.lods[i], files[meta.lods[i].file], meta.lods[i].at));
    this.near.geometry = level(near); this.far.geometry = this.shadow.geometry = level(far); this.image.geometry = level(Math.min(2, far + 1));
    this.uniforms.uDigits.value = digits(world.gl);
    world.add(this.near, this.far, this.image);
    world.shadows.push(this.shadow);
  }
  /** Copy one robot from its pose. */
  robot(i, pose, who, face) { this.crew.write(i, pose); this.dress(i, who, face); }
  /** Nobody there. */
  hide(i) { const d = this.crew.data, o = i * LINKS * 12; d.fill(0, o, o + LINKS * 12); for (let l = 0; l < LINKS; l++) d[o + l * 12 + 11] = -40; this.lumps.fill(0, i * 28, i * 28 + 28); }
  /** Everything about robot i that follows from its bones. `face`: { lids, gx, gy, mood }. */
  dress(i, { team, number, glow = 0 }, face) {
    const w = this.who, o = i * 8, l = this.lumps, k = i * 28, d = this.crew.data, base = i * LINKS * 12;
    w[o] = team; w[o + 1] = number; w[o + 3] = glow;
    w[o + 4] = face?.lids ?? 1; w[o + 5] = face?.gx ?? 0; w[o + 6] = face?.gy ?? 0; w[o + 7] = face?.mood ?? 0;
    let cx = 0, cy = 0, far = 0;
    LUMPS.forEach(([link, r, x, z], j) => { // soles, knees, hips, chest
      const m = base + link * 12, q = k + j * 4;
      for (let e = 0; e < 3; e++) l[q + e] = d[m + e * 4] * x + d[m + e * 4 + 2] * z + d[m + e * 4 + 3];
      l[q + 3] = r;
      cx += l[q] / 6; cy += l[q + 1] / 6;
    });
    for (let j = 0; j < 6; j++) far = Math.max(far, Math.hypot(l[k + j * 4] - cx, l[k + j * 4 + 1] - cy));
    l[k + 24] = cx; l[k + 25] = cy; l[k + 26] = far + 0.75;
    w[o + 2] = this.sunnyFloor(d[base + 3], d[base + 7]);
  }
  /** How much of the floor around (x, y) lies in the sun; the same windows as in the shader. */
  sunnyFloor(x, y) {
    const s = this.world.shared.uSun.value;
    if (this.world.shared.uSunColor.value.x < 0.01) return 0;
    let sum = 0;
    for (let a = 0; a < 7; a++) {
      const px = x + (a ? 0.55 * Math.cos(a * 1.047) : 0), py = y + (a ? 0.55 * Math.sin(a * 1.047) : 0), t = (7.2 - py) / s.y, wx = px + s.x * t, wz = s.z * t;
      const c = Math.min(4, Math.max(0, Math.floor((wx + 10) / 4))) * 4 - 8;
      if (Math.abs(wx - c) < 1.55 && wz > 3.95 && wz < 6.1) sum++;
    }
    return sum / 7;
  }
  /** p: centre, q: orientation, flat: direction and depth of a dent. */
  ball(i, p, q, flat) {
    this.at[i].set(p[0], p[1], p[2], R);
    this.turn[i].set(q[0], q[1], q[2], q[3]);
    this.flat[i].set(flat[0], flat[1], flat[2], flat[3]);
    const k = (this.count + i) * 28, l = this.lumps;
    l.fill(0, k, k + 28);
    l.set([p[0], p[1], p[2], R], k);
    l.set([p[0], p[1], p[2] < 2.4 ? 0.9 : 0, 0], k + 24);
  }
  update(dt, t) {
    this.crew.bones.send(); this.whoTexture.send(); this.lumpTexture.send();
    this.net.update(dt, this.at.map((v) => [v.x, v.y, v.z]));
    const u = this.dust.uniforms;
    u.uDustTime.value = t;
    u.uPixels.value = this.world.post.main.h * 1.6;
    u.uGust.value.w *= Math.exp(-dt * 1.2);
  }
  gust(x, y, z, s) { this.dust.uniforms.uGust.value.set(x, y, z, s); }
}

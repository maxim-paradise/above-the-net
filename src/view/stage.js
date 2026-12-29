// The gym: baked bounce light per vertex, sunlight through the windows computed per pixel, a varnished
// floor that mirrors everything above it.
import gym from '../../gym/gym.json';
import { HALF, NET, NET_DEEP, WIDE } from '../match/court.js';
import { ENV, LIGHT, ROOM } from './glsl.js';
import { Vec } from './gl.js';
import { asks, mesh, Reader } from './pack.js';
import { SCREEN } from './post.js';

const f = (x) => { const s = String(+x.toFixed(5)); return s.includes('.') ? s : s + '.'; };
const id = Object.fromEntries(gym.materials.map((m, i) => [m[0], i]));

const VERTEX = /* glsl */ `
layout(location = 0) in ivec4 aP;      // place, material
layout(location = 1) in vec3 aN;
layout(location = 2) in vec2 aUv;
layout(location = 3) in vec4 aL0;       // gold, low, sky, lamps: square roots, three colours each
layout(location = 4) in vec4 aL1;
layout(location = 5) in vec4 aL2;
uniform vec3 uBake[4];
uniform mat4 uCam;
out vec3 vP, vN, vLight;
out vec2 vUv;
flat out int vMat;
void main() {
  vP = vec3(aP.xyz) * ${(gym.size / 32767).toExponential(8)};
  vN = aN;
  vUv = aUv;
  vMat = aP.w;
  vec4 a = aL0 * aL0, b = aL1 * aL1, c = aL2 * aL2;
  vLight = a.rgb * uBake[0] + vec3(a.a, b.rg) * uBake[1] + vec3(b.ba, c.r) * uBake[2] + c.gba * uBake[3];
  gl_Position = uCam * vec4(vP, 1.);
}`;

// ---------------------------------------------------------------- floor
/** Boards, old lines of other sports, scuffs. Painted once into a texture: rgb = sqrt(albedo), a = roughness. */
const PAINT = /* glsl */ `
uniform sampler2D uNoise;
in vec2 vUv;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float box(vec2 p, vec2 h, float r, float s) { vec2 d = abs(p) - h; float k = max(d.x, d.y); return 1. - smoothstep(r - s, r + s, abs(k)); }
float ring(vec2 p, float R, float r, float s) { return 1. - smoothstep(r - s, r + s, abs(length(p) - R)); }
void main() {
  vec2 p = (vUv - .5) * vec2(24., 14.4);
  float w = .0571, id = floor(p.y / w), len = 1.35 + .9 * hash(vec2(id, 7.)), k = floor(p.x / len + 9. * hash(vec2(id, 3.)));
  float h = hash(vec2(id, k)), g = hash(vec2(k, id + 41.));
  vec4 a = texture(uNoise, vec2(p.x * .16 + h * 13., p.y * 1.9 + g * 7.)), b = texture(uNoise, p * .11), c = texture(uNoise, vec2(p.x * .7 + g * 5., p.y * 9.));
  float grain = (a.r - .5) * .55 + (c.b - .5) * .35 + (c.g - .5) * .14;
  vec3 wood = mix(vec3(.50, .305, .155), vec3(.70, .49, .29), clamp(.5 + (h - .5) * 1.05 + grain, 0., 1.));
  wood = mix(wood, vec3(.44, .22, .10), step(.93, g) * .6);
  wood *= .92 + .22 * b.r;
  float s = .006, worn = .5 + .5 * smoothstep(.38, .62, texture(uNoise, p * .45).b);
  // Basketball, badminton and tennis lines, half worn away.
  float red = max(box(p, vec2(10.9, 6.05), .025, s), max(ring(p, 1.8, .025, s), box(vec2(p.x, 0.), vec2(0., 9.), .025, s)));
  for (float e = -1.; e < 2.; e += 2.) {
    vec2 q = vec2((p.x - e * 10.9) * -e, p.y);
    if (q.x > 0.) { red = max(red, box(q - vec2(2.0, 0.), vec2(2.0, 1.55), .025, s)); red = max(red, ring(q - vec2(4., 0.), 1.55, .025, s)); red = max(red, ring(q - vec2(1.2, 0.), 5.3, .025, s) * step(abs(q.y), 5.3)); }
  }
  float green = max(box(p - vec2(0., -.05), vec2(6.7, 3.05), .02, s), max(box(p, vec2(5.94, 3.05), .02, s), box(vec2(abs(p.x) - 1.98, 0.), vec2(0., 9.), .02, s) * step(abs(p.y), 3.05)));
  vec3 col = mix(wood, vec3(.42, .055, .035), red * .62 * worn);
  col = mix(col, vec3(.05, .24, .13), green * .5 * worn);
  // Rubber streaks where people brake.
  vec2 r = mat2(.94, .34, -.34, .94) * p, t = mat2(.97, -.24, .24, .97) * p;
  float scuff = smoothstep(.76, .86, texture(uNoise, vec2(r.x * .5, r.y * 7.)).b) + smoothstep(.77, .86, texture(uNoise, vec2(t.x * .43 + .3, t.y * 6.)).r);
  float play = exp(-pow(max(length(p / vec2(5.2, 3.2)) - .55, 0.) * 1.6, 2.));
  col *= 1. - .14 * min(scuff, 1.) * play;
  float rough = .17 + .10 * b.b + .09 * play * smoothstep(.35, .7, texture(uNoise, p * .27).r) + .10 * min(scuff, 1.) + .05 * (h - .5);
  outColor = vec4(sqrt(col), clamp(rough, .08, .6));
}`;

const FLOOR = /* glsl */ `
in vec3 vP, vN, vLight;
flat in int vMat;
uniform sampler2D uWood, uMirror, uFeet;
uniform mat4 uMirrorMat;
uniform vec3 uLamp;
uniform float uPlain; // 1: no mirror (the room as seen by the probe)
uniform vec4 uPuff;   // chalky glow where the ball just landed: x, y, radius, strength
float line(float x, float c, float s) { return cover(x, c - .025, c + .025, s); }
void main() {
  vec3 p = vP, v = normalize(uEye - p);
  vec4 wood = texture(uWood, p.xy / vec2(24., 14.4) + .5);
  vec3 albedo = wood.rgb * wood.rgb;
  float rough = wood.a, dist = length(uEye - p);
  vec2 s = max(fwidth(p.xy), vec2(.0008));
  // Seams between the boards, and the court we play on.
  albedo *= 1. - .62 * bars(p.y, .0571, .0009, s.y) * smoothstep(.05, .012, s.y);
  float inY = cover(p.y, ${f(-WIDE - 0.025)}, ${f(WIDE + 0.025)}, s.y), inX = cover(p.x, ${f(-HALF - 0.025)}, ${f(HALF + 0.025)}, s.x);
  float white = max(max(line(abs(p.x), ${f(HALF)}, s.x), max(line(abs(p.x), 1.5, s.x), line(p.x, 0., s.x))) * inY, line(abs(p.y), ${f(WIDE)}, s.y) * inX);
  float wear = .80 + .20 * smoothstep(.3, .55, texture(uNoise, p.xy * vec2(.9, 1.7)).g);
  albedo = mix(albedo, vec3(.80, .77, .70), white * wear);
  rough = mix(rough, .3, white * .6);

  float sun = sunbeam(p, max(s.x, s.y));
  if (sun > 0.) {
    sun *= shadowSoft(p);
    // Even the net leaves a shadow.
    float t = -p.x / uSun.x;
    if (t > 0.) {
      vec3 q = p + uSun * t;
      float k = max(.004, t * .0095 + s.y);
      if (abs(q.y) < 3. && q.z > ${f(NET - NET_DEEP)} && q.z < ${f(NET + 0.03)}) sun *= 1. - max(bars(q.y, .1, .002, k), bars(q.z - ${f(NET)}, .1, .002, k));
    }
  }
  vec2 fuv = p.xy / vec2(${f(16)}, ${f(10)}) + .5;
  float ao = all(lessThan(abs(fuv - .5), vec2(.5))) ? texture(uFeet, fuv).r : 1.;
  vec3 light = vLight * ao + uSunColor * (sun * uSun.z / PI);
  vec3 col = albedo * light;

  // Varnish.
  float nv = max(v.z, .001), fr = .04 + .96 * pow(1. - nv, 5.) * (1. - rough * .8);
  float board = floor(p.y / .0571);
  vec2 tilt = (vec2(hash(board), hash(board + 57.)) - .5) * .0045 + (texture(uNoise, p.xy * vec2(.35, .9)).rb - .5) * .006;
  tilt *= smoothstep(.06, .01, s.y) * .75 + .25;
  if (uPlain < .5) {
    vec4 m = uMirrorMat * vec4(p + vec3(tilt * 1.6, 0.), 1.);
    vec2 uv = m.xy / m.w;
    float high = textureLod(uMirror, uv, 2.5).a * 9., far = high / max(nv, .06);
    float blur = rough * far / (far + dist) * 15. + rough * .5;
    float lod = clamp(log2(1. + blur), 0., 5.5);
    vec2 px = exp2(lod) / vec2(textureSize(uMirror, 0)) * .62;
    float a = ign(gl_FragCoord.xy) * 6.28;
    vec2 e = vec2(cos(a), sin(a)) * px * .55;
    vec3 r = textureLod(uMirror, uv + e, lod).rgb + textureLod(uMirror, uv - e, lod).rgb + textureLod(uMirror, uv + vec2(-e.y, e.x), lod).rgb + textureLod(uMirror, uv + vec2(e.y, -e.x), lod).rgb;
    col = col * (1. - fr) + r * .25 * fr * mix(1., ao, .35);
  } else col += fr * .3 * light;
  vec3 n = normalize(vec3(tilt * 5., 1.));
  vec3 h = normalize(v + uSun);
  float al = (rough + .06) * (rough + .06), a2 = al * al, nh = sat(dot(n, h)), d = nh * nh * (a2 - 1.) + 1.;
  col += uSunColor * sun * uSun.z * (.04 + .96 * pow(1. - sat(dot(v, h)), 5.)) * min(a2 / (PI * d * d), 40.) * (.5 / mix(2. * uSun.z * nv, uSun.z + nv, al));
  float puff = length(p.xy - uPuff.xy) / max(uPuff.z, 1e-3);
  col += uPuff.w * exp(-pow((puff - 1.) * 5., 2.)) * vec3(1., .85, .6);
  outColor = vec4(min(col, 24.), p.z / 9.);
}`;

// ---------------------------------------------------------------- everything else
const WALLS = /* glsl */ `
in vec3 vP, vN, vLight;
in vec2 vUv;
flat in int vMat;
uniform vec4 uAlbedo[${gym.materials.length}];
uniform sampler2D uSigns, uFeet;
uniform float uLampOn[10], uClock, uPlain;
uniform vec3 uLamp;
void main() {
  vec3 p = vP, n = normalize(vN), v = normalize(uEye - p);
  if (dot(n, v) < 0. && vMat != ${id.decal}) n = -n;
  vec4 m = uAlbedo[vMat];
  vec3 albedo = m.rgb, glow = vec3(0.);
  float rough = m.a, gloss = .04, along = abs(n.y) > .5 ? p.x : p.y, foot = max(length(fwidth(p)), .001), metal = 0.;
  float occ = 1.;
  if (vMat == ${id.panel}) { // tongue and groove boards
    float b = floor(along / .145), h = hash(vec2(b, 3.));
    vec4 g = texture(uNoise, vec2(along * 2.3 + h * 7., p.z * .32 + h * 3.));
    albedo *= .74 + .42 * h + (g.r - .5) * .7 + (texture(uNoise, vec2(along * 9., p.z * .9)).b - .5) * .25;
    albedo = mix(albedo, albedo.brg * vec3(1.4, .9, .5), .06 * h);
    albedo *= 1. - .75 * bars(along, .145, .0035, foot);
    albedo *= .86 + .14 * smoothstep(0., .8, p.z);
    rough = .34 + .22 * g.b;
  } else if (vMat == ${id.plaster} || vMat == ${id.slab}) {
    float g = texture(uNoise, vec2(along, p.z) * .13).r, t = texture(uNoise, vec2(along * .8, p.z * .07)).b;
    albedo *= .86 + .2 * g + .10 * (t - .5) + .05 * (texture(uNoise, vec2(along, p.z) * 2.1).g - .5);
  } else if (vMat == ${id.roof}) { // wood-wool boards
    vec2 q = vec2(p.x, abs(p.y) * 1.035);
    float h = hash(floor(q / vec2(1.82, .91)));
    albedo *= .84 + .2 * h + .5 * (texture(uNoise, q * 1.6).g - .5);
    albedo *= 1. - .6 * max(bars(q.x, 1.82, .006, foot), bars(q.y, .91, .006, foot));
  } else if (vMat == ${id.stagefloor} || vMat == ${id.trim} || vMat == ${id.vault}) {
    float g = texture(uNoise, vMat == ${id.trim} ? vec2(along * .5, p.z * 3.) : vec2(p.y * .3, p.x * 2.5)).r;
    albedo *= .7 + .6 * g;
    if (vMat == ${id.stagefloor}) albedo *= 1. - .5 * bars(p.x, .09, .002, foot);
  } else if (vMat == ${id.velvet} || vMat == ${id.backdrop}) {
    float e = 1. - abs(dot(n, v));
    albedo *= .55 + 1.5 * e * e * e;
    if (vMat == ${id.velvet} && p.z < .95 + .24) albedo = mix(albedo, vec3(.52, .36, .10), smoothstep(1.13, 1.12, p.z)); // gold fringe
  } else if (vMat == ${id.drape}) {
    albedo *= .85 + .3 * texture(uNoise, p.xz * vec2(3., .4)).r;
    if (p.y > 6.) glow = (uSkyLow * .16 + uSunColor * .012) * albedo; // daylight behind the cloth
  } else if (vMat == ${id.lamp}) {
    int k = int(clamp((p.x + 10.) / 4., 0., 4.)) * 2 + int(p.y > 0.);
    glow = vec3(1., .87, .67) * uLampOn[k] * 16.;
  } else if (vMat == ${id.housing} || vMat == ${id.steel}) metal = 1.;
  else if (vMat == ${id.door}) {
    albedo *= .92 + .16 * texture(uNoise, vec2(along, p.z) * .7).r;
    albedo *= 1. - .35 * bars(p.z, .42, .006, foot);
  } else if (vMat == ${id.mat}) albedo *= .85 + .3 * texture(uNoise, p.xy * .8).r;
  else if (vMat == ${id.decal}) {
    if (dot(n, v) < 0.) { n = -n; albedo = vec3(.45, .38, .30); } // back of the cloth
    else {
      vec2 uv = vUv * 8.;
      float cell = floor(uv.y);
      albedo = texture(uSigns, vec2(uv.x, (cell + clamp(fract(uv.y), .004, .996)) / 5.)).rgb;
      if (cell == 3.) { // hands of the clock
        vec2 q = vec2(uv.x, fract(uv.y)) - .5;
        float a = uClock * 6.2831853;
        for (int i = 0; i < 2; i++) {
          float b = i == 0 ? a / 12. : a, l = i == 0 ? .24 : .36, w = i == 0 ? .017 : .011;
          vec2 d = vec2(sin(b), cos(b));
          float t = dot(q, d), o = abs(dot(q, vec2(d.y, -d.x)));
          albedo = mix(albedo, vec3(.02), (1. - smoothstep(w - .004, w + .004, o)) * step(-.05, t) * step(t, l));
        }
      }
      rough = cell > 1.5 && cell < 3.5 ? .4 : .85;
    }
  }
  float nl = dot(n, uSun), sun = 0.;
  if (nl > 0.) { sun = sunbeam(p + n * .004, foot); if (sun > 0.) sun *= shadowTap(p + n * .02); }
  vec3 light = vLight, f0 = mix(vec3(gloss), albedo, metal);
  vec3 col = albedo * (1. - metal) * (light + uSunColor * (sun * max(nl, 0.) / PI)) + glow;
  if (uPlain < .5) {
    float nv = max(dot(n, v), .02);
    vec2 b = envBrdf(rough, nv);
    vec3 r = reflect(-v, n);
    float lum = dot(light, vec3(.4));
    if (rough < .8) col += envGloss(p, r, rough) * (f0 * b.x + b.y) * sat(lum * 7. + .25);
    if (sun > 0. && nl > 0.) col += uSunColor * sun * ggx(n, v, uSun, max(rough, .2), f0);
  } else col += metal * albedo * light;
  outColor = vec4(min(col, 24.), p.z / 9.);
}`;

const SKY_V = /* glsl */ `
uniform mat4 uBack;
out vec3 vDir;
void main() {
  vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1.;
  vec4 a = uBack * vec4(q, 1., 1.), b = uBack * vec4(q, -1., 1.);
  vDir = a.xyz / a.w - b.xyz / b.w;
  gl_Position = vec4(q, .999999, 1.);
}`;
const SKY_F = /* glsl */ `
in vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  // Outside is only seen through the windows, never through a crack between two walls.
  vec3 q = uEye + d * ((sign(d.y) * ${f(ROOM.y)} - uEye.y) / d.y);
  float c = clamp(floor((q.x + 10.) / 4.), 0., 4.) * 4. - 8.;
  bool open = abs(q.x - c) < ${f(ROOM.window.half + 0.02)} && q.z > ${f(ROOM.window.lo - 0.02)} && q.z < ${f(ROOM.window.hi + 0.02)};
  outColor = vec4(open ? min(sky(d), 24.) : vec3(0.), .55);
}`;

/** Who sees what: the room, only the camera, only the floor's mirror, only camera and probe. */
export const SEES = { room: 1, camera: 2, mirror: 4, floor: 8 };

export class Stage {
  constructor(gl, shared, { wood = 4096 } = {}) {
    this.gl = gl;
    this.wood = gl.target({ w: wood, h: Math.round(wood * 0.6), format: 'rgba8', mips: true, aniso: 16 });
    const box = (value) => ({ value });
    this.uniforms = { uWood: box(this.wood.texture), uPlain: box(0), uClock: box(0), uPuff: box(new Vec(0, 0, 1, 0)), uAlbedo: box(gym.materials.map(([, r, g, b, rough]) => new Vec(r, g, b, rough))), ...shared };
    const make = (fragment, more) => ({ program: gl.program(VERTEX, LIGHT + ENV + fragment), uniforms: this.uniforms, ...more });
    this.floor = make(FLOOR, { sees: SEES.floor });
    this.walls = make(WALLS, { sees: SEES.room, cull: false });
    this.sky = { program: gl.program(SKY_V, LIGHT + SKY_F), uniforms: this.uniforms, geometry: gl.nothing, range: [0, 3], write: false, sees: SEES.room };
    this.casters = { program: gl.program('layout(location = 0) in ivec4 aP; uniform mat4 uCam; void main() { gl_Position = uCam * vec4(vec3(aP.xyz) * ' + (gym.size / 32767).toExponential(8) + ', 1.); }', 'void main() {}'), uniforms: {}, cull: false, offset: true };
    this.boards = { program: gl.program(SCREEN, PAINT), uniforms: { uNoise: shared.uNoise }, geometry: gl.nothing, range: [0, 3], test: false, write: false };
  }
  /** Unpack the hall: floor, walls and what casts a shadow lie one after the other. */
  load(bytes) {
    const head = gym.pack, { index, of, P, N, tags: [mat, cast, ...uv], soft } = mesh(new Reader(bytes, asks(head)), head), n = head.verts, data = new ArrayBuffer(n * 28);
    const s = new Int16Array(data), b = new Int8Array(data), u = new Uint8Array(data);
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < 3; c++) { s[i * 14 + c] = Math.round(P[of[i] * 3 + c] * head.grid); b[i * 28 + 8 + c] = Math.round(N[i * 3 + c] * 127); }
      s[i * 14 + 3] = mat[i];
      for (let c = 0; c < 4; c++) u[i * 28 + 12 + c] = uv[c][i];
      for (let c = 0; c < 12; c++) u[i * 28 + 16 + c] = soft[LIGHTS[c]][i];
    }
    const group = [0, 0, 0], order = (v) => (cast[v] ? 2 : gym.materials[mat[v]][0] === 'floor' ? 0 : 1), list = new Uint16Array(index.length);
    for (let i = 0; i < index.length; i += 3) group[order(index[i])] += 3;
    const at = [0, group[0], group[0] + group[1]];
    for (let i = 0; i < index.length; i += 3) { const g = order(index[i]); for (let k = 0; k < 3; k++) list[at[g]++] = index[i + k]; }
    const geometry = this.gl.geometry({ index: list, buffers: [{ data, stride: 28, at: [[0, 4, 'SHORT', 0, 'int'], [1, 4, 'BYTE', 8, true], [2, 2, 'UNSIGNED_SHORT', 12, true], ...[0, 1, 2].map((k) => [3 + k, 4, 'UNSIGNED_BYTE', 16 + k * 4, true])] }] });
    Object.assign(this.floor, { geometry, range: [0, group[0]] });
    Object.assign(this.walls, { geometry, range: [group[0], group[1] + group[2]] });
    Object.assign(this.casters, { geometry, range: [group[0] + group[1], group[2]] });
  }
  paint() {
    const { gl } = this;
    gl.begin(this.wood);
    gl.draw(this.boards);
    gl.end(this.wood);
  }
}
/** The packed light has green first, because red and blue follow it. */
const LIGHTS = Array.from({ length: 12 }, (_, c) => c - (c % 3) + [1, 0, 2][c % 3]);
export { ROOM };

// Things that move by themselves: headband tails and the streak behind a hard ball. And the marks that
// tell a person where and when: timing ring, target on the floor, the path the ball would take.
import meta from '../../model/g1.json';
import { TORSO } from '../rig.js';
import { NET, R } from '../match/court.js';
import { Vec } from './gl.js';
import { ENV, LIGHT } from './glsl.js';
import { SEES } from './stage.js';
import { QUAD, TEAM } from './actors.js';

const N = 7, SEG = 0.036;

/** Two cloth tails per robot, simulated as chains. */
export class Tails {
  constructor(world, count) {
    this.count = count;
    this.p = new Float32Array(count * 2 * N * 3); this.o = new Float32Array(count * 2 * N * 3);
    const verts = count * 2 * N * 2, I = [];
    this.pos = new Float32Array(verts * 3); this.nrm = new Float32Array(verts * 3);
    const team = new Float32Array(verts);
    for (let c = 0; c < count * 2; c++) for (let i = 0; i < N; i++) {
      const a = (c * N + i) * 2;
      team[a] = team[a + 1] = c < count ? 0 : 1;
      if (i < N - 1) I.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const { gl, shared } = world, flat = (data, place, size, live) => ({ data, live, at: [[place, size, 'FLOAT']] });
    this.geometry = gl.geometry({ index: Uint16Array.from(I), buffers: [flat(this.pos, 0, 3, true), flat(this.nrm, 1, 3, true), flat(team, 2, 1)] });
    world.add({
      geometry: this.geometry, uniforms: { ...shared, uTeam: { value: TEAM } }, cull: false, sees: SEES.camera, order: -1,
      program: gl.program(`layout(location = 0) in vec3 aP; layout(location = 1) in vec3 aN; layout(location = 2) in float aTeam; uniform mat4 uCam; out vec3 vP, vN; out float vTeam;
        void main() { vP = aP; vN = aN; vTeam = aTeam; gl_Position = uCam * vec4(aP, 1.); }`,
      LIGHT + ENV + `in vec3 vP, vN; in float vTeam; uniform vec3 uTeam[2]; uniform vec3 uLamp;
        void main() { vec3 n = normalize(vN), v = normalize(uEye - vP); if (dot(n, v) < 0.) n = -n;
          vec3 a = uTeam[int(vTeam + .5)]; float s = sunbeam(vP, .015); if (s > 0.) s *= shadowNear(vP, n); float d = dot(n, uSun);
          outColor = vec4(a * (envLight(n) * 1.4 + uLamp * .12 + uSunColor * s * (max(d, 0.) + max(-d, 0.) * .55) / PI), vP.z / 9.); }`),
    });
    this.fresh = true;
  }
  /** `bones`: transform rows of all links as written for the shader. */
  update(bones, dt, links = 30) {
    const { p, o, count } = this, k = meta.knot, h = Math.min(dt, 1 / 30);
    for (let c = 0; c < count * 2; c++) {
      const b = (c >> 1) * links * 12 + TORSO * 12, side = c & 1 ? -1 : 1;
      const at = (x, y, z, r) => bones[b + r * 4] * x + bones[b + r * 4 + 1] * y + bones[b + r * 4 + 2] * z + bones[b + r * 4 + 3];
      const s = c * N * 3, root = [0, 1, 2].map((r) => at(k[0] - 0.008, k[1] + side * 0.008, k[2], r)), back = [0, 1, 2].map((r) => at(k[0] - 0.05, side * 0.03, k[2] - 0.02, r) - at(k[0], 0, k[2], r));
      const jump = this.fresh || Math.hypot(root[0] - p[s], root[1] - p[s + 1], root[2] - p[s + 2]) > 0.5;
      if (jump) for (let i = 0; i < N; i++) for (let r = 0; r < 3; r++) p[s + i * 3 + r] = o[s + i * 3 + r] = root[r] + (r === 2 ? -i * SEG : back[r] * i * 0.2);
      else if (h > 0) {
        for (let i = 1; i < N; i++) for (let r = 0; r < 3; r++) {
          const a = s + i * 3 + r, v = (p[a] - o[a]) * Math.exp(-h * 2.6);
          o[a] = p[a];
          p[a] += v + (r === 2 ? -9.81 * h * h * 0.8 : 0);
        }
        for (let r = 0; r < 3; r++) p[s + r] = o[s + r] = root[r];
        for (let i = 0; i < 1; i++) for (let r = 0; r < 3; r++) p[s + 3 + r] += (root[r] + back[r] * 0.6 - p[s + 3 + r]) * 0.35;
        for (let n = 0; n < 5; n++) for (let i = 1; i < N; i++) {
          const a = s + i * 3, q = a - 3, dx = p[a] - p[q], dy = p[a + 1] - p[q + 1], dz = p[a + 2] - p[q + 2], l = Math.hypot(dx, dy, dz) || 1e-6, f = (l - SEG) / l, w = i === 1 ? 0 : 0.5;
          p[a] -= dx * f * (1 - w); p[a + 1] -= dy * f * (1 - w); p[a + 2] -= dz * f * (1 - w);
          p[q] += dx * f * w; p[q + 1] += dy * f * w; p[q + 2] += dz * f * w;
        }
      }
      // Ribbon: width along the robot's left, twisting a little towards the tip.
      const lx = bones[b + 1], ly = bones[b + 5], lz = bones[b + 9];
      for (let i = 0; i < N; i++) {
        const a = s + i * 3, q = i ? a - 3 : a, e = i < N - 1 ? a + 3 : a, w = 0.0115 * (1 - 0.15 * (i / (N - 1))), v = (c * N + i) * 6;
        const tx = p[e] - p[q], ty = p[e + 1] - p[q + 1], tz = p[e + 2] - p[q + 2];
        let nx = ly * tz - lz * ty, ny = lz * tx - lx * tz, nz = lx * ty - ly * tx;
        const l = Math.hypot(nx, ny, nz) || 1;
        nx /= l; ny /= l; nz /= l;
        for (let r = 0; r < 3; r++) { const d = [lx, ly, lz][r] * w; this.pos[v + r] = p[a + r] - d; this.pos[v + 3 + r] = p[a + r] + d; }
        this.nrm.set([nx, ny, nz, nx, ny, nz], v);
      }
    }
    this.fresh = false;
    this.geometry.send(0, 1);
  }
}

/** Light streak behind the ball. */
export class Streak {
  constructor(world, n = 26) {
    this.n = n;
    this.list = [];
    this.pos = new Float32Array(n * 6); this.a = new Float32Array(n * 2);
    const { gl } = world, I = [], side = new Float32Array(n * 2), flat = (data, place, size, live) => ({ data, live, at: [[place, size, 'FLOAT']] });
    for (let i = 0; i < n; i++) { side[i * 2] = -1; side[i * 2 + 1] = 1; if (i < n - 1) I.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2); }
    this.geometry = gl.geometry({ index: Uint16Array.from(I), buffers: [flat(this.pos, 0, 3, true), flat(this.a, 1, 1, true), flat(side, 2, 1)] });
    this.tint = new Vec(1, 0.8, 0.5);
    this.mesh = {
      geometry: this.geometry, uniforms: { uTint: { value: this.tint } }, blend: 'add', write: false, cull: false, sees: SEES.camera, order: 15,
      program: gl.program('layout(location = 0) in vec3 aP; layout(location = 1) in float aFade; layout(location = 2) in float aSide; uniform mat4 uCam; out float vA, vS; void main() { vA = aFade; vS = aSide; gl_Position = uCam * vec4(aP, 1.); }',
        'in float vA, vS; uniform vec3 uTint; void main() { outColor = vec4(uTint * vA * pow(max(1. - vS * vS, 0.), 1.5), 0.); }'),
    };
    world.add(this.mesh);
  }
  update(p, t, eye, strength = 1) {
    const l = this.list, last = l[0];
    if (last && (t < last.t || Math.hypot(p[0] - last.p[0], p[1] - last.p[1], p[2] - last.p[2]) > 1.6)) l.length = 0;
    if (!l[0] || t > l[0].t + 1e-5) l.unshift({ t, p: [...p] });
    while (l.length > 1 && l[l.length - 1].t < t - 0.2) l.pop();
    const { n, pos, a } = this;
    // Resample by time so that the streak does not depend on the frame rate.
    let j = 0;
    const at = (q) => { while (j < l.length - 2 && l[j + 1].t > q) j++; const A = l[j], B = l[Math.min(j + 1, l.length - 1)], u = A.t - B.t > 1e-6 ? Math.min(1, Math.max(0, (A.t - q) / (A.t - B.t))) : 0; return A.p.map((v, i) => v + (B.p[i] - v) * u); };
    let prev = null;
    for (let i = 0; i < n; i++) {
      const c = at(t - (0.16 * i) / (n - 1)), d = at(t - (0.16 * (i + 0.6)) / (n - 1)), dir = [c[0] - d[0], c[1] - d[1], c[2] - d[2]], sp = Math.hypot(...dir) / ((0.16 * 0.6) / (n - 1));
      const v = [eye.x - c[0], eye.y - c[1], eye.z - c[2]];
      let s = [dir[1] * v[2] - dir[2] * v[1], dir[2] * v[0] - dir[0] * v[2], dir[0] * v[1] - dir[1] * v[0]];
      const m = Math.hypot(...s);
      s = m > 1e-9 ? s.map((k) => k / m) : prev ?? [0, 0, 1];
      prev = s;
      const w = R * 0.86 * (1 - (i / n) * 0.75);
      for (let r = 0; r < 3; r++) { pos[i * 6 + r] = c[r] - s[r] * w; pos[i * 6 + 3 + r] = c[r] + s[r] * w; }
      a[i * 2] = a[i * 2 + 1] = strength * Math.min(1, Math.max(0, (sp - 6.5) / 7)) * (1 - i / (n - 1)) ** 1.6 * 0.85 * (i ? 1 : 0.4);
    }
    this.geometry.send(0, 1);
  }
}

const SEEK = /* glsl */ `
uniform sampler2D uDepth;
uniform float uGhost;
float seen() { return gl_FragCoord.z <= texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).r + 2e-5 ? 1. : uGhost; }`;
const MARK = QUAD + 'uniform vec3 uAt; uniform float uSize; out vec2 vQ; ';
const BILL = MARK + 'uniform mat4 uView, uProj; void main() { vec4 c = uView * vec4(uAt, 1.); vQ = QUAD[gl_VertexID] * uSize; c.xy += vQ; gl_Position = uProj * c; }';
const FLAT = MARK + 'uniform mat4 uCam; void main() { vQ = QUAD[gl_VertexID] * uSize; gl_Position = uCam * vec4(uAt + vec3(vQ, 0.), 1.); }';
const WALL = MARK + 'uniform mat4 uCam; void main() { vQ = QUAD[gl_VertexID] * vec2(.55, .3); gl_Position = uCam * vec4(uAt + vec3(0., vQ), 1.); }';

export class Cues {
  constructor(world) {
    this.world = world;
    const { gl } = world, depth = { value: world.post.main.z }, over = { blend: 'mix', test: false, write: false, cull: false };
    const make = (vertex, fragment, extra, size, ghost) => {
      const u = { uDepth: depth, uGhost: { value: ghost }, uAt: { value: new Vec() }, uSize: { value: size }, uAlpha: { value: 0 }, uTint: { value: new Vec(1, 0.93, 0.78) }, ...extra };
      const m = { u, uniforms: u, geometry: gl.nothing, range: [0, 6], program: this.programs[fragment] ??= gl.program(vertex, SEEK + 'in vec2 vQ; uniform float uAlpha; uniform vec3 uTint;' + fragment), ...over };
      world.overlay.push(m);
      return m;
    };
    this.programs = {}; // three hitters share one
    this.ring = make(BILL, `uniform float uR, uGoal, uHot, uBurst;
      float line(float d, float w) { float s = fwidth(d) + 1e-5; return 1. - smoothstep(w, w + s * 1.5, abs(d)); }
      void main() { float d = length(vQ), px = fwidth(d);
        float a = line(d - uGoal, max(.0045, px * .7)) * .85;
        float b = line(d - uR, max(.009, px * 1.1)) * step(uGoal * .5, uR);
        float g = smoothstep(uGoal, uR, d) * smoothstep(uR + .001, uR, d) * .16 * step(uGoal, uR);
        vec3 c = mix(uTint, vec3(1., .33, .10), uHot * b);
        float k = max(a, max(b, g)) * uAlpha;
        float q = line(d - uGoal - (1. - uBurst) * .30, .012 * uBurst) * uBurst;
        outColor = vec4(mix(c, vec3(1., .82, .36), step(k, q)), max(k, q) * seen()); }`, { uR: { value: 0.4 }, uGoal: { value: R + 0.028 }, uHot: { value: 0 }, uBurst: { value: 0 } }, 0.75, 0.75);
    this.target = make(FLAT, `uniform float uTip, uPulse;
      void main() { float d = length(vQ), s = fwidth(d) + 1e-5, a = atan(vQ.y, vQ.x), r = mix(.30, .19, uTip) * (1. + .10 * uPulse);
        float ring = 1. - smoothstep(.016, .016 + s, abs(d - r));
        ring *= smoothstep(.16, .20, abs(fract(a / 1.5707963 + .5) - .5) + uTip * .0);
        float dot_ = 1. - smoothstep(.032, .032 + s, d);
        float cross_ = (1. - smoothstep(.009, .009 + s, min(abs(vQ.x), abs(vQ.y)))) * step(r - .07, d) * step(d, r + .06);
        float glow = exp(-d * d * 14.) * .22;
        outColor = vec4(uTint, max(max(ring, max(dot_, cross_)), glow) * uAlpha * seen()); }`, { uTip: { value: 0 }, uPulse: { value: 0 } }, 0.5, 0.3);
    this.feet = make(FLAT, `uniform float uTurn;
      void main() { float d = length(vQ), s = fwidth(d) + 1e-5, a = atan(vQ.y, vQ.x) + uTurn;
        float k = (1. - smoothstep(.012, .012 + s, abs(d - .36))) * smoothstep(.0, .06, abs(fract(a * .477464 ) - .5) - .12);
        outColor = vec4(uTint, (k + exp(-pow(d - .3, 2.) * 60.) * .10) * uAlpha * seen()); }`, { uTurn: { value: 0 } }, 0.5, 0.12);
    this.picks = [0, 1, 2].map(() => make(BILL, `uniform float uOn;
      void main() { vec2 q = vQ / mix(.75, 1.15, uOn); float s = fwidth(q.y) + 1e-5; float d = max(abs(q.x) * .86 - q.y * .5, q.y) - .045;
        float f = 1. - smoothstep(0., s * 1.5, d), o = 1. - smoothstep(.006, .006 + s, abs(d));
        outColor = vec4(uTint, max(o, f * uOn) * uAlpha * seen()); }`, { uOn: { value: 0 } }, 0.16, 1));
    this.guard = make(WALL,
      `void main() { float w = max(abs(vQ.x) - .42, 0.), s = fwidth(vQ.y) + 1e-5; float l = 1. - smoothstep(.012, .012 + s, length(vec2(w, vQ.y + .16)));
        float up = smoothstep(.22, -.16, vQ.y) * step(-.16, vQ.y) * (1. - smoothstep(.36, .46, abs(vQ.x))) * .28;
        outColor = vec4(uTint, max(l, up) * uAlpha * seen()); }`, {}, 1, 1);
    // Path of the ball as a dashed ribbon.
    const M = (this.m = 48), I = [], k = new Float32Array(M * 4);
    this.path = new Float32Array(M * 6);
    for (let i = 0; i < M; i++) { k.set([i / (M - 1), -1, i / (M - 1), 1], i * 4); if (i < M - 1) I.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2); }
    this.ribbon = gl.geometry({ index: Uint16Array.from(I), buffers: [{ data: this.path, live: true, at: [[0, 3, 'FLOAT']] }, { data: k, at: [[1, 2, 'FLOAT']] }] });
    const u = { uDepth: depth, uGhost: { value: 0.5 }, uAlpha: { value: 0 }, uTint: { value: new Vec(1, 0.93, 0.78) }, uFlow: { value: 0 } };
    this.arc = { u, uniforms: u, geometry: this.ribbon, ...over, program: gl.program('layout(location = 0) in vec3 aP; layout(location = 1) in vec2 aK; uniform mat4 uCam; out vec2 vK; void main() { vK = aK; gl_Position = uCam * vec4(aP, 1.); }',
      SEEK + 'in vec2 vK; uniform float uAlpha, uFlow; uniform vec3 uTint; void main() { float f = fract(vK.x * 17. - uFlow), s = fwidth(vK.x * 17.); float d = smoothstep(.0, s + .02, f) * (1. - smoothstep(.55, .55 + s + .02, f)); float e = 1. - smoothstep(.55, 1., abs(vK.y)); outColor = vec4(uTint, d * e * uAlpha * seen() * smoothstep(0., .08, vK.x)); }') };
    world.overlay.push(this.arc);
    this.all = [this.ring, this.target, this.feet, ...this.picks, this.guard, this.arc];
  }
  /** Lay the dashed line along a flight. */
  trace(flight, t0, t1, eye) {
    const { m, path } = this;
    let last = null;
    for (let i = 0; i < m; i++) {
      const t = t0 + ((t1 - t0) * i) / (m - 1), c = flight.at(t), d = flight.velocity(t), v = [eye.x - c[0], eye.y - c[1], eye.z - c[2]], far = Math.hypot(...v);
      let s = [d[1] * v[2] - d[2] * v[1], d[2] * v[0] - d[0] * v[2], d[0] * v[1] - d[1] * v[0]];
      const l = Math.hypot(...s) || 1, w = 0.0034 * far + 0.004;
      s = last = l > 1e-6 ? s.map((k) => (k / l) * w) : last ?? [0, 0, w];
      for (let r = 0; r < 3; r++) { path[i * 6 + r] = c[r] - s[r]; path[i * 6 + 3 + r] = c[r] + s[r]; }
    }
    this.ribbon.send(0);
  }
  fade(mark, goal, dt, rate = 12) {
    const a = mark.u.uAlpha;
    a.value += (goal - a.value) * (1 - Math.exp(-dt * rate));
    mark.visible = a.value > 0.01 || (mark.u.uBurst?.value ?? 0) > 0.01;
  }
  hide() { for (const m of this.all) { m.u.uAlpha.value = 0; m.visible = false; } }
}
export { NET };

// The camera after the shutter: sun shafts cut by whoever jumps through them, bloom, film response.
import * as T from 'three';
import { LIGHT, ROOM } from './glsl.js';

const f = (x) => { const s = String(+x.toFixed(5)); return s.includes('.') ? s : s + '.'; };
const VERT = 'varying vec2 vUv; void main() { vUv = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }';
const tri = new T.BufferGeometry().setAttribute('position', new T.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const eye = new T.Camera();

class Pass {
  constructor(fragmentShader, uniforms = {}, defines = {}) {
    this.material = new T.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false });
    this.u = this.material.uniforms;
    this.scene = new T.Scene();
    const m = new T.Mesh(tri, this.material);
    m.frustumCulled = false;
    this.scene.add(m);
  }
  draw(renderer, target) {
    renderer.setRenderTarget(target);
    renderer.render(this.scene, eye);
  }
}

const SHAFTS = /* glsl */ `
varying vec2 vUv;
uniform highp sampler2D uDepth;
uniform mat4 uInverse;
uniform vec2 uClip;
void main() {
  float z = texture(uDepth, vUv).r;
  vec4 q = uInverse * vec4(vec3(vUv, z) * 2. - 1., 1.);
  vec3 d = q.xyz / q.w - uEye;
  float len = length(d);
  d /= len;
  float lin = uClip.x * uClip.y / (uClip.y - z * (uClip.y - uClip.x)), sum = 0.;
  if (uSunColor.x > .01) {
    // Only march where the height at which the ray came through the wall lies inside a window.
    float k = uSun.z / uSun.y, g = uEye.z + k * (${f(ROOM.y)} - uEye.y), s = d.z - k * d.y, a = 0., b = min(len, 32.);
    float u = (${f(ROOM.window.lo)} - g) / s, w = (${f(ROOM.window.hi)} - g) / s;
    a = max(a, min(u, w)); b = min(b, max(u, w));
    float e = (${f(ROOM.y)} - uEye.y) / d.y, h = (${f(-ROOM.y)} - uEye.y) / d.y;
    a = max(a, min(e, h)); b = min(b, max(e, h));
    if (b > a) {
      float step_ = (b - a) / float(STEPS), j = ign(gl_FragCoord.xy);
      for (int i = 0; i < STEPS; i++) {
        vec3 p = uEye + d * (a + step_ * (float(i) + j));
        float l = sunbeam(p, .07);
        if (l > 0.) l *= shadowTap(p);
        if (l > 0.) sum += l * smoothstep(1.2, 6., a + step_ * float(i)) * (.55 + .9 * smoothstep(.3, .75, texture(uNoise, p.xz * .11 + vec2(uAir.x * .008, p.y * .07)).r)) * step_;
      }
      float c = dot(d, uSun), m = .58;
      sum *= (1. - m * m) / (12.566 * pow(1. + m * m - 2. * m * c, 1.5));
    }
  }
  gl_FragColor = vec4(sum, lin, 0., 1.);
}`;

const SOFTEN = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uFrom;
uniform vec2 uStep;
void main() {
  vec2 c = texture(uFrom, vUv).rg;
  float sum = c.r * .2, w = .2;
  for (int i = 1; i <= 4; i++) for (float s = -1.; s < 2.; s += 2.) {
    vec2 t = texture(uFrom, vUv + uStep * s * (float(i) - .25)).rg;
    float k = exp(-float(i * i) * .11) * .2 * exp(-abs(t.g - c.g) * 3. / (1. + c.g * .25));
    sum += t.r * k; w += k;
  }
  gl_FragColor = vec4(sum / w, c.g, 0., 1.);
}`;

const DOWN = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uFrom;
uniform float uFirst;
vec3 tap(vec2 o) { vec3 c = texture(uFrom, vUv + o / vec2(textureSize(uFrom, 0))).rgb; return uFirst > .5 ? c / (1. + max(c.r, max(c.g, c.b)) * .12) : c; }
void main() {
  vec3 c = tap(vec2(0.)) * .125;
  c += (tap(vec2(-1., -1.)) + tap(vec2(1., -1.)) + tap(vec2(-1., 1.)) + tap(vec2(1., 1.))) * .125;
  c += (tap(vec2(-2., 0.)) + tap(vec2(2., 0.)) + tap(vec2(0., -2.)) + tap(vec2(0., 2.))) * .0625;
  c += (tap(vec2(-2., -2.)) + tap(vec2(2., -2.)) + tap(vec2(-2., 2.)) + tap(vec2(2., 2.))) * .03125;
  gl_FragColor = vec4(c, 1.);
}`;
const UP = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uFrom, uSame;
uniform float uMix;
void main() {
  vec2 s = 1. / vec2(textureSize(uFrom, 0));
  vec3 c = texture(uFrom, vUv).rgb * 4.;
  c += (texture(uFrom, vUv + vec2(s.x, 0.)).rgb + texture(uFrom, vUv - vec2(s.x, 0.)).rgb + texture(uFrom, vUv + vec2(0., s.y)).rgb + texture(uFrom, vUv - vec2(0., s.y)).rgb) * 2.;
  c += texture(uFrom, vUv + s).rgb + texture(uFrom, vUv - s).rgb + texture(uFrom, vUv + vec2(s.x, -s.y)).rgb + texture(uFrom, vUv + vec2(-s.x, s.y)).rgb;
  gl_FragColor = vec4(mix(texture(uSame, vUv).rgb, c / 16., uMix), 1.);
}`;

const FILM = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uScene, uBloom, uShafts;
uniform highp sampler2D uDepth;
uniform vec3 uSunColor, uAirColor;
uniform vec2 uClip;
uniform vec4 uLook;  // exposure, focus (slow motion), fade to black, grain seed
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
// AgX by Troy Sobotka, polynomial by Benjamin Wrensch (MIT), matrices as in three.js.
vec3 agx(vec3 c) {
  c = mat3(.6274, .0691, .0164, .3293, .9195, .0880, .0433, .0113, .8956) * c;
  c = mat3(.856627153315983, .137318972929847, .11189821299995, .0951212405381588, .761241990602591, .0767994186031903, .0482516061458583, .101439036467562, .811302368396859) * c;
  c = clamp((log2(max(c, 1e-10)) + 12.47393) / 16.5, 0., 1.);
  vec3 a = c * c, b = a * a;
  c = 15.5 * b * a - 40.14 * b * c + 31.96 * b - 6.868 * a * c + .4298 * a + .1191 * c - .00232;
  // The look: deeper shadows, richer colour.
  c = pow(max(c, 0.), vec3(1.28));
  c = mix(vec3(dot(c, vec3(.2126, .7152, .0722))), c, 1.32);
  c = mat3(1.1271005818144368, -.1413297634984383, -.14132976349843826, -.11060664309660323, 1.157823702216272, -.11060664309660294, -.016493938717834573, -.016493938717834257, 1.2519364065950405) * c;
  c = pow(max(c, 0.), vec3(2.2));
  return clamp(mat3(1.6605, -.1246, -.0182, -.5876, 1.1329, -.1006, -.0728, -.0083, 1.1187) * c, 0., 1.);
}
void main() {
  vec2 o = vUv - .5;
  float edge = dot(o, o);
  vec3 c = texture(uScene, vUv).rgb;
  if (uLook.y > .001) { // the world narrows for a moment
    vec2 s = o * edge * .016 * uLook.y;
    c.r = texture(uScene, vUv + s).r; c.b = texture(uScene, vUv - s).b;
  }
  float z = texture(uDepth, vUv).r, lin = uClip.x * uClip.y / (uClip.y - z * (uClip.y - uClip.x));
  vec2 px = 1. / vec2(textureSize(uShafts, 0));
  float sum = 0., w = 1e-4;
  for (int i = 0; i < 4; i++) {
    vec2 q = texture(uShafts, vUv + (vec2(i & 1, i >> 1) - .5) * px).rg;
    float k = 1. / (.02 + abs(q.g - lin) / (1. + lin * .1));
    sum += q.r * k; w += k;
  }
  vec3 bloom = texture(uBloom, vUv).rgb;
  c = mix(c, bloom, .075 + .05 * uLook.y) + uSunColor * uAirColor * (sum / w);
  c *= uLook.x * (1. - edge * (.62 + .9 * uLook.y));
  c = agx(c);
  c = mix(c, c * c * (3. - 2. * c), .12);
  c = mix(12.92 * c, 1.055 * pow(max(c, 1e-5), vec3(1. / 2.4)) - .055, step(.0031308, c));
  float g = hash(gl_FragCoord.xy + uLook.w * 61.) + hash(gl_FragCoord.xy + 17. + uLook.w * 37.) - 1.;
  c += g * (.011 + .010 * (1. - dot(c, vec3(.33))));
  gl_FragColor = vec4(c * uLook.z, 1.);
}`;

export class Post {
  constructor(shared, { samples = 4, steps = 22, levels = 5 } = {}) {
    const half = { type: T.HalfFloatType, depthBuffer: false };
    this.main = new T.WebGLRenderTarget(8, 8, { type: T.HalfFloatType, samples });
    this.main.depthTexture = new T.DepthTexture(8, 8, T.UnsignedIntType);
    this.mirror = new T.WebGLRenderTarget(8, 8, { type: T.HalfFloatType, generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter });
    this.air = [0, 1].map(() => new T.WebGLRenderTarget(8, 8, { ...half, format: T.RGFormat }));
    this.chain = Array.from({ length: levels }, () => [0, 1].map(() => new T.WebGLRenderTarget(8, 8, half)));
    const clip = { value: new T.Vector2(0.1, 80) }, depth = { value: this.main.depthTexture };
    this.shafts = new Pass(LIGHT + SHAFTS, Object.assign({ uDepth: depth, uInverse: { value: new T.Matrix4() }, uClip: clip }, shared), { STEPS: steps });
    this.soften = new Pass(SOFTEN, { uFrom: { value: null }, uStep: { value: new T.Vector2() } });
    this.down = new Pass(DOWN, { uFrom: { value: null }, uFirst: { value: 0 } });
    this.up = new Pass(UP, { uFrom: { value: null }, uSame: { value: null }, uMix: { value: 0.6 } });
    this.film = new Pass(FILM, { uScene: { value: this.main.texture }, uBloom: { value: this.chain[0][1].texture }, uShafts: { value: this.air[0].texture },
      uDepth: depth, uSunColor: shared.uSunColor, uAirColor: { value: new T.Vector3(0.016, 0.0165, 0.018) }, uClip: clip, uLook: { value: new T.Vector4(1, 0, 1, 0) } });
  }
  resize(w, h) {
    this.main.setSize(w, h);
    const a = (k) => [Math.max(2, Math.round(w * k)), Math.max(2, Math.round(h * k))];
    this.mirror.setSize(...a(0.5));
    for (const t of this.air) t.setSize(...a(0.5));
    this.chain.forEach((pair, i) => pair.forEach((t) => t.setSize(...a(0.5 / 2 ** i))));
  }
  /** Everything between the finished scene and the screen. */
  finish(renderer, camera, target = null) {
    const { shafts, soften, down, up, film, air, chain } = this;
    film.u.uClip.value.set(camera.near, camera.far);
    shafts.u.uInverse.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
    shafts.draw(renderer, air[0]);
    const px = [1 / air[0].width, 1 / air[0].height];
    soften.u.uFrom.value = air[0].texture; soften.u.uStep.value.set(px[0], 0); soften.draw(renderer, air[1]);
    soften.u.uFrom.value = air[1].texture; soften.u.uStep.value.set(0, px[1]); soften.draw(renderer, air[0]);
    let from = this.main.texture;
    chain.forEach(([d], i) => { down.u.uFrom.value = from; down.u.uFirst.value = i ? 0 : 1; down.draw(renderer, d); from = d.texture; });
    for (let i = chain.length - 2; i >= 0; i--) {
      up.u.uFrom.value = from; up.u.uSame.value = chain[i][0].texture; up.draw(renderer, chain[i][1]);
      from = chain[i][1].texture;
    }
    film.draw(renderer, target);
  }
}
export { Pass, tri };

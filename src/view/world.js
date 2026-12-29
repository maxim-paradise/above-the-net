// Puts the evening together, frame by frame: shadow map, contact shade, room probe, mirror, scene, film.
import { Camera, Gl, HALVE, Mat, Vec } from './gl.js';
import { Evening } from './evening.js';
import { noiseTexture, signs } from './textures.js';
import { SEES, Stage } from './stage.js';
import { Post } from './post.js';

/** `lods`: which model the camera sees when a robot is close, and which one otherwise and in the shadow map. */
export const QUALITY = {
  high: { shadow: 2048, samples: 4, steps: 24, wood: 4096, pixels: 3.4e6, ratio: 2, dust: 900, lods: [0, 1] },
  medium: { shadow: 2048, samples: 4, steps: 16, wood: 4096, pixels: 2.1e6, ratio: 1.5, dust: 600, lods: [1, 2] },
  low: { shadow: 1024, samples: 2, steps: 10, wood: 2048, pixels: 1.1e6, ratio: 1.25, dust: 260, lods: [1, 2] },
};
/** The six directions of a cube picture, and what is up in each. */
const SIDES = [[1, 0, 0, 0, -1, 0], [-1, 0, 0, 0, -1, 0], [0, 1, 0, 0, 0, 1], [0, -1, 0, 0, 0, -1], [0, 0, 1, 0, -1, 0], [0, 0, -1, 0, -1, 0]];

export class World {
  /** Starts all shaders compiling. What there is to see arrives later, with `load`. */
  constructor(canvas, quality = QUALITY.high) {
    this.quality = quality;
    const gl = (this.gl = new Gl(canvas, !!window.keepDrawing));
    this.scene = []; this.shadows = []; this.marks = []; // marks: contact shade on the floor
    this.overlay = []; // drawn after the film, in display colours
    this.evening = new Evening();

    const s = quality.shadow, box = (value) => ({ value });
    this.shadowMap = gl.target({ w: s, h: s, depth: 'read', compare: true });
    const depth = this.shadowMap.z;
    this.sunCam = new Camera({ box: [-1, 1, -1, 1] });
    this.feet = gl.target({ w: 640, h: 400, format: 'r8' });
    this.feetCam = new Camera({ box: [-8, 8, -5, 5], near: 0, far: 20, up: [0, 1, 0] });
    this.feetCam.position.set(0, 0, 10);
    this.feetCam.lookAt(0, 0, 0).update();
    this.cube = gl.target({ w: 128, h: 128, format: 'rgb', depth: true, mips: true, cube: true });
    this.blank = gl.texture({ w: 1, h: 1, format: 'rgba8', cube: true }); // stands in while the room is having its picture taken
    this.probe = new Vec(-0.4, 0, 1.5);
    this.sides = SIDES.map(([x, y, z, ...up]) => { const c = new Camera({ fov: 90, near: 0.05, up, sees: SEES.room | SEES.floor }); c.position.copy(this.probe); return c.lookAt(this.probe.x + x, this.probe.y + y, this.probe.z + z).update(); });
    this.dirty = 6;
    this.fresh = true;

    this.shared = {
      uEye: box(new Vec()), uNoise: box(noiseTexture(gl)), uShadow: box(depth), uShadowZ: box({ kind: depth.kind, sampler: true, get id() { return depth.id; } }),
      uShadowMat: box(new Mat()), uShadowSize: box(new Vec()), uEnv: box(this.cube.texture), uProbe: box(this.probe),
      uFeet: box(this.feet.texture), uMirror: box(null), uMirrorMat: box(new Mat()), uSigns: box(null), ...this.evening.uniforms,
    };
    this.post = new Post(gl, this.shared, quality);
    this.shared.uMirror.value = this.post.mirror.texture;
    this.stage = new Stage(gl, this.shared, { wood: quality.wood });

    this.camera = new Camera({ sees: SEES.room | SEES.camera | SEES.floor });
    this.mirrorCam = new Camera({ sees: SEES.room | SEES.mirror });
    this.scale = 1;
    this.look = { focus: 0, fade: 1 };
    this.aimSun();
    gl.again = () => { this.stage.paint(); this.dirty = 6; this.fresh = true; };
  }
  load(hall) {
    const { stage } = this;
    stage.load(hall);
    this.shared.uSigns.value = signs(this.gl);
    stage.paint();
    this.add(stage.floor, stage.walls, stage.sky);
    this.shadows.push(stage.casters);
  }
  /** Things in front come first, so that what they hide is never computed; what lets light through comes last. */
  add(...things) { this.scene.push(...things); this.scene.sort((a, b) => (a.order ?? 0) - (b.order ?? 0)); }
  /** Wait until the driver has compiled everything. */
  async ready(tick) {
    for (let k; (k = this.gl.compiled()) < 1; ) { tick?.(k); await new Promise((r) => setTimeout(r, 8)); }
  }
  /** Fit the sun's shadow camera around the court. */
  aimSun() {
    const sun = this.shared.uSun.value, c = this.sunCam, lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    c.position.set(sun.x * 14, sun.y * 14, sun.z * 14);
    c.lookAt(0, 0, 0).update();
    const v = c.view.e;
    for (const x of [-7, 7]) for (const y of [-4.9, 4.4]) for (const z of [0, 2.7]) for (let r = 0; r < 3; r++) { const q = v[r] * x + v[r + 4] * y + v[r + 8] * z + v[r + 12]; lo[r] = Math.min(lo[r], q); hi[r] = Math.max(hi[r], q); }
    Object.assign(c, { box: [lo[0], hi[0], lo[1], hi[1]], near: Math.max(0.01, -hi[2] - 0.5), far: -lo[2] + 6 });
    c.update();
    this.shared.uShadowMat.value.mul(HALVE, c.all);
    this.shared.uShadowSize.value.set(1 / this.quality.shadow, Math.min(hi[0] - lo[0], hi[1] - lo[1]), c.far - c.near);
  }
  resize(w, h) {
    const q = this.quality, dpr = Math.min(window.devicePixelRatio || 1, q.ratio), k = Math.min(dpr, Math.sqrt(q.pixels / (w * h))) * this.scale;
    const { canvas } = this.gl.gl, W = Math.max(64, Math.round(w * k)), H = Math.max(64, Math.round(h * k));
    if (canvas.width !== W) canvas.width = W;
    if (canvas.height !== H) canvas.height = H;
    this.post.resize(W, H);
    this.camera.aspect = w / h;
    this.camera.update();
  }
  aimMirror() {
    // The same camera under the floor, looking up: flip the world instead of the triangles.
    const { camera: c, mirrorCam: m } = this, e = c.world.e;
    m.up.set(e[4], e[5], -e[6]);
    m.position.set(e[12], e[13], -e[14]);
    m.lookAt(e[12] - e[8], e[13] - e[9], -(e[14] - e[10]));
    m.fov = c.fov; m.aspect = c.aspect; m.near = c.near; m.far = c.far;
    m.update();
    this.shared.uMirrorMat.value.mul(HALVE, m.all);
  }
  /** Draw a list into a target. */
  into(target, list, camera, how) {
    const { gl } = this;
    gl.begin(target, how);
    for (const m of list) if (m.visible !== false && (!m.sees || m.sees & camera.sees)) gl.draw(m, camera);
    if (target) gl.end(target);
  }
  render({ evening = this.evening.value, time = 0 } = {}) {
    const { gl, scene, camera, post, shared, stage } = this;
    if (gl.lost) return;
    if (this.evening.set(evening, time)) { this.aimSun(); this.dirty = Math.max(this.dirty, 6); }
    camera.update();
    if (shared.uSunColor.value.x > 0.01) this.into(this.shadowMap, this.shadows, this.sunCam);
    this.into(this.feet, this.marks, this.feetCam, { clear: [1, 1, 1, 1] });
    // One side of the room per frame is enough to keep up with a sunset.
    if (this.dirty > 0) {
      stage.uniforms.uPlain.value = 1;
      shared.uEnv.value = this.blank;
      shared.uEye.value.copy(this.probe);
      if (this.fresh) { for (let face = 0; face < 6; face++) this.into(this.cube, scene, this.sides[face], { face }); this.fresh = false; } else { this.dirty--; this.into(this.cube, scene, this.sides[this.dirty], { face: this.dirty }); }
      stage.uniforms.uPlain.value = 0;
      shared.uEnv.value = this.cube.texture;
    }
    this.aimMirror();
    shared.uEye.value.copy(this.mirrorCam.position);
    this.into(post.mirror, scene, this.mirrorCam);
    shared.uEye.value.copy(camera.position);
    this.into(post.main, scene, camera);
    post.film.u.uLook.value.set(1.55 * this.evening.exposure * (this.look.exposure ?? 1), this.look.focus, this.look.fade, (time * 13.7) % 1);
    post.finish(camera);
    this.into(null, this.overlay, camera);
  }
}

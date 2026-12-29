// Puts the evening together, frame by frame: shadow map, contact shade, room probe, mirror, scene, film.
import * as T from 'three';
import { LINKS } from '../rig.js';
import { Evening } from './evening.js';
import { noiseTexture, signs } from './textures.js';
import { Stage } from './stage.js';
import { Post } from './post.js';

/** Who sees what: 0 room, 1 camera only, 2 mirror only, 3 camera and probe but not the mirror. */
export const SEEN = { room: 0, camera: 1, mirror: 2, floor: 3 };

export const QUALITY = {
  high: { shadow: 2048, samples: 4, steps: 24, wood: 4096, pixels: 3.4e6, ratio: 2, dust: 900, lods: [0, 1] },
  medium: { shadow: 2048, samples: 4, steps: 16, wood: 4096, pixels: 2.1e6, ratio: 1.5, dust: 600, lods: [1, 2] },
  low: { shadow: 1024, samples: 2, steps: 10, wood: 2048, pixels: 1.1e6, ratio: 1.25, dust: 260, lods: [1, 2] },
};

export class World {
  constructor(canvas, gymBytes, quality = QUALITY.high) {
    this.quality = quality;
    const renderer = (this.renderer = new T.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: !!window.keepDrawing }));
    renderer.autoClear = false;
    renderer.outputColorSpace = T.LinearSRGBColorSpace; // our own film response writes display values
    renderer.toneMapping = T.NoToneMapping;
    renderer.info.autoReset = false;
    this.scene = new T.Scene();
    this.scene.matrixWorldAutoUpdate = true;
    this.shadows = new T.Scene();
    this.marks = new T.Scene(); // contact shade on the floor
    this.overlay = new T.Scene(); // drawn after the film, in display colours
    this.evening = new Evening();

    const s = quality.shadow;
    this.shadowMap = new T.WebGLRenderTarget(s, s, { type: T.HalfFloatType, format: T.RedFormat, minFilter: T.NearestFilter, magFilter: T.NearestFilter });
    const depth = (this.shadowMap.depthTexture = new T.DepthTexture(s, s, T.UnsignedIntType));
    depth.compareFunction = T.LessEqualCompare;
    depth.minFilter = depth.magFilter = T.LinearFilter;
    this.sunCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.sunCam.up.set(0, 0, 1);
    this.feet = new T.WebGLRenderTarget(640, 400, { depthBuffer: false });
    this.feetCam = new T.OrthographicCamera(-8, 8, 5, -5, 0, 20);
    this.feetCam.position.set(0, 0, 10);
    this.feetCam.updateMatrixWorld();
    this.cube = new T.WebGLCubeRenderTarget(128, { type: T.HalfFloatType, generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter });
    this.blank = new T.WebGLCubeRenderTarget(1); // stands in while the room is having its picture taken
    this.probe = new T.CubeCamera(0.05, 60, this.cube);
    this.probe.position.set(-0.4, 0, 1.5);
    this.probe.coordinateSystem = renderer.coordinateSystem;
    this.probe.updateCoordinateSystem();
    this.probe.layers.enable(SEEN.floor);
    this.probe.updateMatrixWorld(true);
    this.dirty = 6;

    this.shared = Object.assign({
      uEye: { value: new T.Vector3() }, uNoise: { value: noiseTexture() }, uShadow: { value: depth }, uShadowZ: { value: this.shadowMap.texture },
      uShadowMat: { value: new T.Matrix4() }, uShadowSize: { value: new T.Vector3() }, uEnv: { value: this.cube.texture }, uProbe: { value: this.probe.position },
      uFeet: { value: this.feet.texture }, uMirror: { value: null }, uMirrorMat: { value: new T.Matrix4() }, uSigns: { value: signs() },
    }, this.evening.uniforms);
    this.post = new Post(this.shared, quality);
    this.stage = new Stage(gymBytes, this.shared, { wood: quality.wood });
    this.stage.paint(renderer);
    this.stage.floor.layers.set(SEEN.floor);
    this.scene.add(this.stage.floor, this.stage.walls, this.stage.sky);
    this.shadowMaterial = (side = T.DoubleSide) => new T.ShaderMaterial({
      vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: 'void main() { gl_FragColor = vec4(gl_FragCoord.z); }', side, polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 3,
    });
    const props = new T.Mesh(this.stage.casters, this.shadowMaterial());
    props.scale.setScalar(17);
    props.frustumCulled = false;
    this.shadows.add(props);

    this.camera = new T.PerspectiveCamera(38, 1, 0.12, 60);
    this.camera.up.set(0, 0, 1);
    this.camera.layers.enable(SEEN.camera);
    this.camera.layers.enable(SEEN.floor);
    this.mirrorCam = new T.PerspectiveCamera();
    this.mirrorCam.layers.enable(SEEN.mirror);
    this.scale = 1;
    this.look = { focus: 0, fade: 1 };
    this.aimSun();
  }
  /** Fit the sun's shadow camera around the court. */
  aimSun() {
    const sun = this.shared.uSun.value, c = this.sunCam;
    c.position.set(0, 0, 0).addScaledVector(sun, 14);
    c.lookAt(0, 0, 0);
    c.updateMatrixWorld(true);
    const inv = new T.Matrix4().copy(c.matrixWorld).invert(), b = new T.Box3(), v = new T.Vector3();
    for (const x of [-7, 7]) for (const y of [-4.9, 4.4]) for (const z of [0, 2.7]) b.expandByPoint(v.set(x, y, z).applyMatrix4(inv));
    Object.assign(c, { left: b.min.x, right: b.max.x, bottom: b.min.y, top: b.max.y, near: Math.max(0.01, -b.max.z - 0.5), far: -b.min.z + 6 });
    c.updateProjectionMatrix();
    this.shared.uShadowMat.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(inv);
    this.shared.uShadowSize.value.set(1 / this.quality.shadow, Math.min(c.right - c.left, c.top - c.bottom), c.far - c.near);
  }
  resize(w, h) {
    const q = this.quality, dpr = Math.min(window.devicePixelRatio || 1, q.ratio);
    const k = Math.min(dpr, Math.sqrt(q.pixels / (w * h))) * this.scale;
    this.size = [w, h];
    this.renderer.setPixelRatio(1);
    const W = Math.max(64, Math.round(w * k)), H = Math.max(64, Math.round(h * k));
    this.renderer.setSize(W, H, false);
    this.post.resize(W, H);
    this.shared.uMirror.value = this.post.mirror.texture;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
  aimMirror() {
    const { camera, mirrorCam: m } = this;
    // The same camera under the floor, looking up: flip the world instead of the triangles.
    const e = camera.matrixWorld.elements, p = new T.Vector3().setFromMatrixPosition(camera.matrixWorld);
    const f = new T.Vector3(-e[8], -e[9], -e[10]), u = new T.Vector3(e[4], e[5], e[6]);
    m.up.set(u.x, u.y, -u.z);
    m.position.set(p.x, p.y, -p.z);
    m.lookAt(p.x + f.x, p.y + f.y, -(p.z + f.z));
    m.updateMatrixWorld(true);
    m.projectionMatrix.copy(camera.projectionMatrix);
    m.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    m.near = camera.near; m.far = camera.far;
    this.shared.uMirrorMat.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(m.projectionMatrix).multiply(m.matrixWorldInverse);
  }
  render({ evening = this.evening.value, time = 0 } = {}) {
    const { renderer, scene, camera, post, shared, stage } = this;
    renderer.info.reset();
    if (this.evening.set(evening, time)) { this.aimSun(); this.dirty = Math.max(this.dirty, 6); }
    camera.updateMatrixWorld(true);
    renderer.setClearColor(0xffffff, 1);
    renderer.setRenderTarget(this.shadowMap);
    renderer.clear();
    renderer.render(this.shadows, this.sunCam);
    renderer.setRenderTarget(this.feet);
    renderer.clear();
    renderer.render(this.marks, this.feetCam);
    renderer.setClearColor(0x000000, 1);
    // One side of the room per frame is enough to keep up with a sunset.
    if (this.dirty > 0) {
      const all = this.first !== false;
      this.first = false;
      stage.uniforms.uPlain.value = 1;
      shared.uEnv.value = this.blank.texture;
      shared.uEye.value.copy(this.probe.position);
      for (let i = all ? 0 : --this.dirty; all ? i < 6 : i === this.dirty; i++) {
        renderer.setRenderTarget(this.cube, i % 6);
        renderer.clear();
        renderer.render(scene, this.probe.children[i % 6]);
        if (!all) break;
      }
      stage.uniforms.uPlain.value = 0;
      shared.uEnv.value = this.cube.texture;
      if (all) this.dirty = 6;
    }
    this.aimMirror();
    shared.uEye.value.copy(this.mirrorCam.position);
    renderer.setRenderTarget(post.mirror);
    renderer.clear();
    renderer.render(scene, this.mirrorCam);
    shared.uEye.value.setFromMatrixPosition(camera.matrixWorld);
    renderer.setRenderTarget(post.main);
    renderer.clear();
    renderer.render(scene, camera);
    const l = post.film.u.uLook.value;
    l.set(1.55 * this.evening.exposure * (this.look.exposure ?? 1), this.look.focus, this.look.fade, (time * 13.7) % 1);
    post.finish(renderer, camera, null);
    if (this.overlay.children.length) {
      renderer.setRenderTarget(null);
      renderer.render(this.overlay, camera);
    }
  }
}
export { LINKS };

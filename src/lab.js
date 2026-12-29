// Motion lab: a contact sheet of poses. Used while authoring, not shipped with the game.
import * as T from 'three';
import meta from '../model/g1.json';
import blob from '../model/g1.bin?url';
import { Rig, Pose } from './rig.js';
import { Crew, skinned } from './view/robots.js';
import { Body } from './motion/body.js';
import { Player } from './motion/skills.js';
import * as poses from './motion/poses.js';

const bytes = new Uint8Array(await (await fetch(blob)).arrayBuffer());
export const rig = new Rig(meta);
const renderer = new T.WebGLRenderer({ canvas: document.querySelector('#c'), antialias: true, preserveDrawingBuffer: true });
renderer.shadowMap.enabled = true;
renderer.toneMapping = T.ACESFilmicToneMapping;
const scene = new T.Scene();
scene.background = new T.Color(0xcfd3d6);
scene.add(new T.HemisphereLight(0xffffff, 0x99887a, 2.2));
const sun = new T.DirectionalLight(0xfff0dd, 3);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.01;
scene.add(sun, sun.target);
const floor = new T.Mesh(new T.PlaneGeometry(200, 200), new T.MeshStandardMaterial({ color: 0xc9a274, roughness: 0.8 }));
floor.receiveShadow = true;
scene.add(floor);
const grid = new T.GridHelper(40, 160, 0x8a6a45, 0xb38f63);
grid.rotation.x = Math.PI / 2;
grid.position.z = 0.001;
scene.add(grid);
const cam = new T.PerspectiveCamera(20, 1, 1, 200);
cam.up.set(0, 0, 1);
let crew, mesh;
function stock(count, lod) {
  if (mesh) scene.remove(mesh);
  crew = new Crew(meta, bytes, count);
  const look = (s) => {
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLocal; varying float vAO; flat varying vec4 vTag;')
      .replace('#include <color_fragment>', `
        float k = vTag.y;
        diffuseColor.rgb = k < .5 ? vec3(.82) : k < 1.5 ? vec3(.09) : k < 2.5 ? vec3(.8,.2,.07) : k < 3.5 ? vec3(.02) : k < 4.5 ? vec3(.07) : k < 5.5 ? vec3(.12) : k < 6.5 ? vec3(.9,.25,.1) : vec3(.01);
        if (vTag.w > .5 && k < .5) diffuseColor.rgb *= vec3(.86,.93,1.);
        diffuseColor.rgb *= .25 + .75 * vAO;`);
  };
  mesh = new T.Mesh(crew.levels[lod], skinned(new T.MeshStandardMaterial({ roughness: 0.45, metalness: 0.05 }), crew.uniforms, look));
  mesh.customDepthMaterial = skinned(new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking }), crew.uniforms);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  scene.add(mesh);
}
const balls = [];
/** poses: [{pose, x, y, label, ball}], cam: {eye, at, fov} in metres */
window.sheet = ({ items, eye, at, fov = 20, w = 1600, h = 900, lod = 0 }) => {
  renderer.setPixelRatio(1);
  renderer.setSize(w, h);
  stock(items.length, lod);
  items.forEach((it, i) => crew.write(i, it.pose));
  crew.commit();
  balls.splice(0).forEach((b) => scene.remove(b));
  for (const it of items) if (it.ball) {
    const b = new T.Mesh(new T.SphereGeometry(0.105, 24, 16), new T.MeshStandardMaterial({ color: 0xffcc33 }));
    b.castShadow = true;
    b.position.set(...it.ball);
    scene.add(b);
    balls.push(b);
  }
  cam.fov = fov;
  cam.aspect = w / h;
  cam.position.set(...eye);
  cam.lookAt(...at);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
  const r = Math.max(4, ...items.map((i) => Math.hypot(i.pose.T[0] - at[0], i.pose.T[1] - at[1]) + 2));
  sun.position.set(at[0] - 6, at[1] - 9, 16);
  sun.target.position.set(at[0], at[1], 0);
  Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 0.1, far: 60 });
  sun.shadow.camera.updateProjectionMatrix();
  renderer.render(scene, cam);
  document.querySelector('#tags').innerHTML = items.filter((i) => i.label != null).map((it) => {
    const p = new T.Vector3(it.pose.T[0], it.pose.T[1], 0).project(cam);
    return `<span style="left:${((p.x + 1) / 2) * w}px;top:${((1 - p.y) / 2) * h + 14}px">${it.label}</span>`;
  }).join('');
};
/** Freeze a pose, optionally shifted for display. */
window.snap = (body, dx = 0, dy = 0, label = null, ball = null) => {
  const p = { R: body.pose.R.slice(), T: body.pose.T.slice() };
  for (let i = 0; i < p.T.length; i += 3) { p.T[i] += dx; p.T[i + 1] += dy; }
  return { pose: p, label, ball: ball && [ball[0] + dx, ball[1] + dy, ball[2]] };
};
/** Step a body from t0 to t1 and call `each(t)` whenever one of `times` is reached. */
window.run = (body, t0, t1, times, each, tick, dt = 1 / 120) => {
  let k = 0;
  for (let n = 0; ; n++) {
    const t = t0 + n * dt;
    tick?.(t);
    body.update(t, dt, body.look ?? null);
    while (k < times.length && t >= times[k] - 1e-6) each(times[k++], body);
    if (t >= t1) break;
  }
};
/** Tight, almost orthographic framing of all items seen from direction `from`. */
window.fit = ({ items, from = [0, -1, 0.08], w = 1900, h = 700, top = 1.62, pad = 0.35, lod = 1 }) => {
  const d = new T.Vector3(...from).normalize(), right = new T.Vector3().crossVectors(new T.Vector3(0, 0, 1), d).normalize();
  const up = new T.Vector3().crossVectors(d, right);
  let a = 1e9, b = -1e9, c = 1e9, e = -1e9;
  for (const it of items) for (const z of [0, it.top ?? top]) {
    const p = new T.Vector3(it.pose.T[0], it.pose.T[1], z);
    a = Math.min(a, p.dot(right) - pad); b = Math.max(b, p.dot(right) + pad);
    c = Math.min(c, p.dot(up) - 0.12); e = Math.max(e, p.dot(up));
  }
  const need = Math.max(e - c, ((b - a) * h) / w), dist = 60;
  const m = right.clone().multiplyScalar((a + b) / 2).add(up.clone().multiplyScalar((c + e) / 2));
  const mid = new T.Vector3(...items[0].pose.T.slice(0, 3));
  m.add(d.clone().multiplyScalar(mid.dot(d)));
  const eye = m.clone().add(d.clone().multiplyScalar(dist));
  window.sheet({ items, eye: eye.toArray(), at: m.toArray(), fov: (2 * Math.atan(need / 2 / dist) * 180) / Math.PI, w, h, lod });
};
window.Body = Body;
window.Player = Player;
window.poses = poses;
window.T = T;
window.rig = rig;
window.Pose = Pose;
window.ready = true;

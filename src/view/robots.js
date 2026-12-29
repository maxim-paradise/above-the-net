// All robots of one level of detail in one draw call. Every link is rigid, so a vertex needs a single bone;
// the 30 link transforms of each robot live in one small float texture.
import { LINKS, TORSO } from '../rig.js';
import { asks, mesh, Reader } from './pack.js';

const MIRROR = [[1, 6, 6], [16, 22, 7]]; // first and last link on the left, and how far away the right one is

/** Unpack one level of detail and add the right half of the robot. Twelve bytes per vertex: place, tag, normal, occlusion. */
export function robotMesh(head, bytes, at) {
  const { index, of, P, N, tags: [link, kind], soft: [ao] } = mesh(new Reader(bytes, asks(head), at), head), n = head.verts, twin = new Int32Array(n).fill(-1);
  const step = (l) => { for (const [a, b, d] of MIRROR) if (l >= a && l <= b) return d; return 0; };
  let total = n, faces = index.length;
  for (let i = 0; i < n; i++) if (step(link[i])) twin[i] = total++;
  for (let i = 0; i < index.length; i += 3) if (twin[index[i]] >= 0) faces += 3;
  const data = new ArrayBuffer(total * 12), s = new Int16Array(data), b = new Int8Array(data), list = new (total > 65535 ? Uint32Array : Uint16Array)(faces);
  const put = (v, i, side) => {
    const p = of[i] * 3;
    for (let c = 0; c < 3; c++) { const m = c === 1 && side ? -1 : 1; s[v * 6 + c] = Math.round(P[p + c] * head.grid) * m; b[v * 12 + 8 + c] = Math.round(N[i * 3 + c] * 127) * m; }
    s[v * 6 + 3] = (link[i] + (side ? step(link[i]) : 0)) | (kind[i] << 5);
    b[v * 12 + 11] = ao[i] >> 1;
  };
  for (let i = 0; i < n; i++) { put(i, i, 0); if (twin[i] >= 0) put(twin[i], i, 1); }
  list.set(index);
  for (let i = 0, k = index.length; i < index.length; i += 3) if (twin[index[i]] >= 0) { list[k++] = twin[index[i]]; list[k++] = twin[index[i + 2]]; list[k++] = twin[index[i + 1]]; }
  return { data, index: list };
}

export const BONES = /* glsl */ `
layout(location = 0) in ivec4 aP; // place, and link + 32 kind
layout(location = 1) in vec4 aN;  // normal, occlusion
uniform sampler2D uBones;
uniform float uScale;
uniform int uBots[8];
uniform mat4 uCam;
mat3 boneR; vec3 boneT, boneP;
int bot;
void fetchBone() {
  bot = uBots[gl_InstanceID];
  int x = (aP.w & 31) * 3;
  vec4 a = texelFetch(uBones, ivec2(x, bot), 0), b = texelFetch(uBones, ivec2(x + 1, bot), 0), c = texelFetch(uBones, ivec2(x + 2, bot), 0);
  boneR = mat3(a.x, b.x, c.x, a.y, b.y, c.y, a.z, b.z, c.z);
  boneT = vec3(a.w, b.w, c.w);
  boneP = vec3(aP.xyz) * uScale;
}
`;

export class Crew {
  constructor(gl, meta, count) {
    this.gl = gl;
    this.count = count;
    this.data = new Float32Array(LINKS * 3 * 4 * count);
    this.bones = gl.texture({ w: LINKS * 3, h: count, format: 'rgba32', filter: 'near', data: this.data });
    this.uniforms = { uBones: { value: this.bones }, uScale: { value: meta.scale / 32767 } };
    this.all = Int32Array.from({ length: count }, (_, i) => i);
  }
  level(head, bytes, at) {
    const { data, index } = robotMesh(head, bytes, at);
    return this.gl.geometry({ index, buffers: [{ data, stride: 12, at: [[0, 4, 'SHORT', 0, 'int'], [1, 4, 'BYTE', 8, true]] }] });
  }
  /** Copy a pose into the texture. */
  write(i, { R, T }) {
    const d = this.data;
    for (let l = 0, o = i * LINKS * 12; l < LINKS; l++) for (let r = 0; r < 3; r++, o += 4) {
      const k = l * 9 + r * 3;
      d[o] = R[k]; d[o + 1] = R[k + 1]; d[o + 2] = R[k + 2]; d[o + 3] = T[l * 3 + r];
    }
  }
  /** Who is in the picture, and close enough to need the finer model? Fills two lists for uBots and returns their lengths. */
  sort(camera, height, near, far) {
    const v = camera.view.e, d = this.data, tan = Math.tan((camera.fov * Math.PI) / 360), wide = tan * camera.aspect;
    let a = 0, b = 0;
    for (let i = 0; i < this.count; i++) {
      const o = (i * LINKS + TORSO) * 12, x = d[o + 3], y = d[o + 7], z = d[o + 11], r = 1.15;
      const cx = v[0] * x + v[4] * y + v[8] * z + v[12], cy = v[1] * x + v[5] * y + v[9] * z + v[13], deep = -(v[2] * x + v[6] * y + v[10] * z + v[14]);
      if (deep < -r || Math.abs(cx) > deep * wide + r * Math.sqrt(1 + wide * wide) || Math.abs(cy) > deep * tan + r * Math.sqrt(1 + tan * tan)) continue;
      if (((deep - 0.5) * 2 * tan) / height < FINE) near[a++] = i; else far[b++] = i;
    }
    return [a, b];
  }
}
/** Below this many metres per pixel the finer model shows. */
const FINE = 0.0016;

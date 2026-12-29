// All robots in one draw call per level of detail. Every link is rigid, so a vertex needs a single
// bone index; the 30 link transforms of each robot live in one small float texture.
import * as T from 'three';
import { LINKS } from '../rig.js';

const MIRROR = { leg: [1, 6, 6], arm: [16, 22, 7] }; // first, last left link and offset to the right one

export function decodeModel(meta, bytes) {
  const at = (type, offset, count) => new type(bytes.buffer, bytes.byteOffset + offset, count);
  return meta.lods.map((lod) => {
    const n = lod.verts;
    const pos = at(Int16Array, lod.pos, n * 3), nrm = at(Int8Array, lod.nrm, n * 3);
    const tag = at(Uint8Array, lod.meta, n * 3);
    const idx = at(lod.wide ? Uint32Array : Uint16Array, lod.idx, lod.tris * 3);
    const offset = (link) => {
      for (const [a, b, d] of Object.values(MIRROR)) if (link >= a && link <= b) return d;
      return 0;
    };
    // Append mirrored copies of everything on the left side.
    const twin = new Int32Array(n).fill(-1);
    let total = n;
    for (let i = 0; i < n; i++) if (offset(tag[i * 3])) twin[i] = total++;
    const P = new Int16Array(total * 3), N = new Int8Array(total * 3), M = new Uint8Array(total * 4);
    P.set(pos);
    N.set(nrm);
    for (let i = 0; i < n; i++) {
      M.set([tag[i * 3], tag[i * 3 + 1], tag[i * 3 + 2], 0], i * 4);
      const j = twin[i];
      if (j < 0) continue;
      P.set([pos[i * 3], -pos[i * 3 + 1], pos[i * 3 + 2]], j * 3);
      N.set([nrm[i * 3], -nrm[i * 3 + 1], nrm[i * 3 + 2]], j * 3);
      M.set([tag[i * 3] + offset(tag[i * 3]), tag[i * 3 + 1], tag[i * 3 + 2], 1], j * 4);
    }
    const faces = [];
    for (let f = 0; f < idx.length; f += 3) {
      const [a, b, c] = [idx[f], idx[f + 1], idx[f + 2]];
      faces.push(a, b, c);
      if (twin[a] >= 0) faces.push(twin[a], twin[c], twin[b]);
    }
    return { P, N, M, I: Uint32Array.from(faces) };
  });
}

export const BONES = /* glsl */ `
uniform highp sampler2D uBones;
uniform float uScale;
attribute vec4 aTag;   // link, surface kind, occlusion, right side
attribute float aBot;
varying vec3 vLocal;
varying float vAO;
flat varying vec4 vTag; // link, kind, robot, side
mat3 boneR; vec3 boneT; vec3 boneP;
void fetchBone() {
  int y = int(aBot + .5), x = int(aTag.x + .5) * 3;
  vec4 a = texelFetch(uBones, ivec2(x, y), 0), b = texelFetch(uBones, ivec2(x + 1, y), 0),
       c = texelFetch(uBones, ivec2(x + 2, y), 0);
  boneR = mat3(a.x, b.x, c.x, a.y, b.y, c.y, a.z, b.z, c.z);
  boneT = vec3(a.w, b.w, c.w);
  boneP = position * uScale;
  vLocal = boneP;
  vAO = aTag.z / 255.;
  vTag = vec4(aTag.x, aTag.y, aBot, aTag.w);
}
`;

export function skinned(material, uniforms, patch) {
  material.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\n' + BONES)
      .replace('#include <beginnormal_vertex>', 'fetchBone();\nvec3 objectNormal = boneR * normal;')
      .replace('#include <begin_vertex>', (s.vertexShader.includes('beginnormal_vertex') &&
        !s.vertexShader.includes('USE_DISPLACEMENTMAP') ? '' : 'fetchBone();\n') +
        'vec3 transformed = boneR * boneP + boneT;');
    patch?.(s);
  };
  material.customProgramCacheKey = () => material.type + (patch ? patch.name : '') + 'g1';
  return material;
}

export class Crew {
  constructor(meta, bytes, count) {
    this.count = count;
    this.data = new Float32Array(LINKS * 3 * 4 * count);
    this.bones = new T.DataTexture(this.data, LINKS * 3, count, T.RGBAFormat, T.FloatType);
    this.bones.needsUpdate = true;
    this.uniforms = { uBones: { value: this.bones }, uScale: { value: meta.scale } };
    this.levels = decodeModel(meta, bytes).map((lod) => {
      const g = new T.InstancedBufferGeometry();
      g.setAttribute('position', new T.BufferAttribute(lod.P, 3, true));
      g.setAttribute('normal', new T.BufferAttribute(lod.N, 3, true));
      g.setAttribute('aTag', new T.BufferAttribute(lod.M, 4, false));
      g.setIndex(new T.BufferAttribute(lod.I, 1));
      const who = new T.InstancedBufferAttribute(new Float32Array(count), 1);
      who.setUsage(T.DynamicDrawUsage);
      for (let i = 0; i < count; i++) who.array[i] = i;
      g.setAttribute('aBot', who);
      g.instanceCount = count;
      g.boundingSphere = new T.Sphere(new T.Vector3(), 1e3);
      return g;
    });
  }
  /** Copy a pose into the texture. */
  write(i, pose) {
    const { R, T: P } = pose, d = this.data;
    let o = i * LINKS * 12;
    for (let l = 0; l < LINKS; l++) {
      for (let r = 0; r < 3; r++) {
        d[o++] = R[l * 9 + r * 3]; d[o++] = R[l * 9 + r * 3 + 1]; d[o++] = R[l * 9 + r * 3 + 2];
        d[o++] = P[l * 3 + r];
      }
    }
  }
  commit() {
    this.bones.needsUpdate = true;
  }
}

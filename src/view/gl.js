// WebGL 2 with just as much around it as this game needs. Programs compile side by side while the models are
// still on their way, state and uniforms are sent only when they change, and everything can be made again when
// the browser has taken the graphics card away for a while.

export class Vec {
  constructor(x = 0, y = 0, z = 0, w = 0) { this.set(x, y, z, w); }
  set(x, y, z = 0, w = 0) { this.x = x; this.y = y; this.z = z; this.w = w; return this; }
  copy(v) { return this.set(v.x, v.y, v.z, v.w); }
  scale(k) { return this.set(this.x * k, this.y * k, this.z * k, this.w * k); }
}

/** 4 x 4, column by column. */
export class Mat {
  constructor(...e) { this.e = Float64Array.from(e.length ? e : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]); }
  /** this = a b */
  mul({ e: a }, { e: b }) {
    const o = this.e;
    for (let c = 0; c < 16; c += 4) {
      const x = b[c], y = b[c + 1], z = b[c + 2], w = b[c + 3];
      for (let r = 0; r < 4; r++) o[c + r] = a[r] * x + a[r + 4] * y + a[r + 8] * z + a[r + 12] * w;
    }
    return this;
  }
  /** this = the inverse of m */
  invert({ e: m }) {
    const [a, b, c, d, e, f, g, h, i, j, k, l, n, o, p, q] = m;
    const A = a * f - b * e, B = a * g - c * e, C = a * h - d * e, D = b * g - c * f, E = b * h - d * f, F = c * h - d * g;
    const G = i * o - j * n, H = i * p - k * n, I = i * q - l * n, J = j * p - k * o, K = j * q - l * o, L = k * q - l * p, t = 1 / (A * L - B * K + C * J + D * I - E * H + F * G);
    [f * L - g * K + h * J, c * K - b * L - d * J, o * F - p * E + q * D, k * E - j * F - l * D, g * I - e * L - h * H, a * L - c * I + d * H, p * C - n * F - q * B, i * F - k * C + l * B,
      e * K - f * I + h * G, b * I - a * K - d * G, n * E - o * C + q * A, j * C - i * E - l * A, f * H - e * J - g * G, a * J - b * H + c * G, o * B - n * D - p * A, i * D - j * B + k * A].forEach((v, x) => { this.e[x] = v * t; });
    return this;
  }
}
/** From clip space to texture coordinates. */
export const HALVE = new Mat(0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0.5, 0, 0.5, 0.5, 0.5, 1);

export class Camera {
  constructor({ fov = 38, aspect = 1, near = 0.12, far = 60, up = [0, 0, 1], box = null, sees = 1 } = {}) {
    Object.assign(this, { fov, aspect, near, far, box, sees, up: new Vec(...up), position: new Vec(), world: new Mat(), view: new Mat(), proj: new Mat(), all: new Mat(), back: new Mat() });
  }
  lookAt(x, y, z) {
    const { position: p, up: u } = this, e = this.world.e;
    let c = [p.x - x, p.y - y, p.z - z], l = Math.hypot(...c) || 1;
    c = c.map((v) => v / l);
    let a = [u.y * c[2] - u.z * c[1], u.z * c[0] - u.x * c[2], u.x * c[1] - u.y * c[0]];
    l = Math.hypot(...a) || 1;
    a = a.map((v) => v / l);
    e.set([...a, 0, c[1] * a[2] - c[2] * a[1], c[2] * a[0] - c[0] * a[2], c[0] * a[1] - c[1] * a[0], 0, ...c, 0]);
    return this;
  }
  /** After a change of place, direction or lens. */
  update() {
    const { position: p, near: n, far: f, world: { e: w }, view: { e: v }, proj: { e: q }, box } = this;
    w[12] = p.x; w[13] = p.y; w[14] = p.z;
    for (let r = 0; r < 3; r++) { for (let c = 0; c < 3; c++) v[c * 4 + r] = w[r * 4 + c]; v[12 + r] = -(w[r * 4] * p.x + w[r * 4 + 1] * p.y + w[r * 4 + 2] * p.z); }
    q.fill(0);
    if (box) { const [l, r, b, t] = box; q[0] = 2 / (r - l); q[5] = 2 / (t - b); q[10] = -2 / (f - n); q[12] = (l + r) / (l - r); q[13] = (b + t) / (b - t); q[14] = (n + f) / (n - f); q[15] = 1; }
    else { const k = 1 / Math.tan((this.fov * Math.PI) / 360); q[0] = k / this.aspect; q[5] = k; q[10] = (f + n) / (n - f); q[11] = -1; q[14] = (2 * f * n) / (n - f); }
    this.all.mul(this.proj, this.view);
    this.back.invert(this.all);
    return this;
  }
}
/** What a camera has to say to a program. */
const OWN = { uCam: 'all', uView: 'view', uProj: 'proj', uBack: 'back' };

const HEAD = '#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\nprecision highp samplerCube;\nprecision highp sampler2DShadow;\n';
const BLEND = { mix: ['SRC_ALPHA', 'ONE_MINUS_SRC_ALPHA', 'ONE', 'ONE_MINUS_SRC_ALPHA'], add: ['ONE', 'ONE', 'ZERO', 'ONE'], shade: ['ZERO', 'SRC_COLOR', 'ZERO', 'ONE'] };
/** Uniforms by type: how many numbers, and the call that sends them. */
const SEND = { 0x1406: [1, 'uniform1fv'], 0x8b50: [2, 'uniform2fv'], 0x8b51: [3, 'uniform3fv'], 0x8b52: [4, 'uniform4fv'], 0x1404: [1, 'uniform1iv'], 0x8b5c: [16, 'uniformMatrix4fv'] };

/** Lay a value out as plain numbers. Returns whether anything has changed. */
function lay(out, v, n) {
  if (typeof v === 'number') { const y = Math.fround(v); if (out[0] === y) return false; out[0] = y; return true; }
  if (v instanceof Vec) return four(out, 0, v, n);
  if (v instanceof Mat) v = v.e;
  let fresh = false;
  if (v[0] instanceof Vec) for (let i = 0; i < v.length; i++) fresh = four(out, i * n, v[i], n) || fresh;
  else for (let i = 0; i < out.length; i++) { const y = Math.fround(v[i]); if (out[i] !== y) { out[i] = y; fresh = true; } }
  return fresh;
}
function four(out, k, v, n) {
  const x = Math.fround(v.x), y = Math.fround(v.y), z = n > 2 ? Math.fround(v.z) : 0, w = n > 3 ? Math.fround(v.w) : 0;
  if (out[k] === x && out[k + 1] === y && (n < 3 || out[k + 2] === z) && (n < 4 || out[k + 3] === w)) return false;
  out[k] = x; out[k + 1] = y;
  if (n > 2) out[k + 2] = z;
  if (n > 3) out[k + 3] = w;
  return true;
}

export class Gl {
  constructor(canvas, keep = false) {
    this.gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: keep });
    if (!this.gl) throw new Error('WebGL 2 is not available');
    this.things = [];
    this.lost = false;
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
    canvas.addEventListener('webglcontextrestored', () => { this.start(); for (const t of this.things) t.make(); this.lost = false; this.again?.(); });
    this.start();
  }
  start() {
    const { gl } = this, full = gl.getExtension('EXT_color_buffer_float');
    if (!full) gl.getExtension('EXT_color_buffer_half_float');
    this.sharp = gl.getExtension('EXT_texture_filter_anisotropic');
    this.side = gl.getExtension('KHR_parallel_shader_compile');
    this.formats = {
      rgba8: [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE], srgb8: [gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE], r8: [gl.R8, gl.RED, gl.UNSIGNED_BYTE], rgba32: [gl.RGBA32F, gl.RGBA, gl.FLOAT],
      rgba16: [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT], rg16: [gl.RG16F, gl.RG, gl.HALF_FLOAT], depth: [gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT],
    };
    this.formats.rgb = full ? [gl.R11F_G11F_B10F, gl.RGB, gl.HALF_FLOAT] : this.formats.rgba16; // light without an alpha channel takes half the room
    this.plain = gl.createSampler(); // reads a shadow map as numbers instead of comparing
    for (const [k, v] of [['TEXTURE_MIN_FILTER', 'NEAREST'], ['TEXTURE_MAG_FILTER', 'NEAREST'], ['TEXTURE_WRAP_S', 'CLAMP_TO_EDGE'], ['TEXTURE_WRAP_T', 'CLAMP_TO_EDGE']]) gl.samplerParameteri(this.plain, gl[k], gl[v]);
    this.now = { program: null, vao: null, blend: undefined, test: null, write: null, cull: null, offset: null, units: [], samplers: [] };
  }
  /** Remember how a thing is made, in case it has to be made again. */
  keep(t) { t.make(); this.things.push(t); return t; }

  /** { w, h, format, data or image, mips, filter, wrap, aniso, compare, cube } */
  texture(o) {
    const { gl } = this, kind = o.cube ? gl.TEXTURE_CUBE_MAP : gl.TEXTURE_2D;
    const t = { ...o, kind, id: null, make: () => {
      if (t.id) gl.deleteTexture(t.id);
      t.id = gl.createTexture();
      this.now.units.length = 0;
      const [inside, format, type] = this.formats[t.format], set = (k, v) => gl.texParameteri(kind, gl[k], v), soft = t.filter !== 'near';
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(kind, t.id);
      gl.texStorage2D(kind, t.mips ? 32 - Math.clz32(Math.max(t.w, t.h)) : 1, inside, t.w, t.h);
      set('TEXTURE_MIN_FILTER', t.mips ? gl.LINEAR_MIPMAP_LINEAR : soft ? gl.LINEAR : gl.NEAREST); set('TEXTURE_MAG_FILTER', soft ? gl.LINEAR : gl.NEAREST);
      set('TEXTURE_WRAP_S', t.wrap ? gl.REPEAT : gl.CLAMP_TO_EDGE); set('TEXTURE_WRAP_T', t.wrap ? gl.REPEAT : gl.CLAMP_TO_EDGE);
      if (t.compare) { set('TEXTURE_COMPARE_MODE', gl.COMPARE_REF_TO_TEXTURE); set('TEXTURE_COMPARE_FUNC', gl.LEQUAL); }
      if (t.aniso && this.sharp) gl.texParameterf(kind, this.sharp.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(t.aniso, gl.getParameter(this.sharp.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
      if (t.image) { gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.texSubImage2D(kind, 0, 0, 0, format, type, t.image); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); }
      if (t.data) gl.texSubImage2D(kind, 0, 0, 0, t.w, t.h, format, type, t.data);
      if (t.mips && (t.image || t.data)) gl.generateMipmap(kind);
    }, send: () => { this.bind(0, t); const [, format, type] = this.formats[t.format]; gl.texSubImage2D(kind, 0, 0, 0, t.w, t.h, format, type, t.data); } };
    return this.keep(t);
  }
  bind(unit, t) {
    const { gl, now } = this, s = t.sampler ? this.plain : null;
    if (now.units[unit] !== t.id) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(t.kind, t.id); now.units[unit] = t.id; }
    if ((now.samplers[unit] ?? null) !== s) { gl.bindSampler(unit, s); now.samplers[unit] = s; }
  }

  /** Something to draw into: { w, h, format, depth: 'read' or true, compare, samples, mips, cube }. */
  target(o) {
    const { gl } = this, t = { w: 8, h: 8, ...o, texture: null, z: null, into: [], from: null };
    const { format, depth, cube, mips } = t, spare = [];
    if (format) t.texture = this.texture({ w: t.w, h: t.h, format, mips, cube, aniso: t.aniso });
    if (depth === 'read') t.z = this.texture({ w: t.w, h: t.h, format: 'depth', compare: t.compare, filter: t.compare ? 'soft' : 'near' });
    const store = (at, kind, samples) => { const b = gl.createRenderbuffer(); spare.push(b); gl.bindRenderbuffer(gl.RENDERBUFFER, b); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, kind, t.w, t.h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, b); return b; };
    const frame = (fill) => { const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); fill(); return f; };
    return this.keep(Object.assign(t, {
      make: () => {
        for (const b of spare) gl.deleteRenderbuffer(b);
        for (const f of [...t.into, t.from]) if (f) gl.deleteFramebuffer(f);
        spare.length = 0; t.from = null;
        const inside = format && this.formats[format][0], many = Math.min(t.samples ?? 0, inside ? gl.getInternalformatParameter(gl.RENDERBUFFER, inside, gl.SAMPLES)[0] ?? 0 : 0);
        const whole = (face) => () => {
          if (format) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, cube ? gl.TEXTURE_CUBE_MAP_POSITIVE_X + face : gl.TEXTURE_2D, t.texture.id, 0); else { gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE); }
          if (t.z) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, t.z.id, 0); else if (depth && !many) face ? gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, spare[0]) : store(gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT24, 0);
        };
        t.into = Array.from({ length: cube ? 6 : 1 }, (_, i) => frame(whole(i)));
        if (many) { t.from = t.into[0]; t.into = [frame(() => { store(gl.COLOR_ATTACHMENT0, inside, many); if (depth) store(gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT24, many); })]; }
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost()) throw new Error('WebGL cannot draw into ' + (format ?? 'depth'));
      },
      size: (w, h) => { if (w === t.w && h === t.h) return; t.w = w; t.h = h; for (const x of [t.texture, t.z]) if (x) { x.w = w; x.h = h; x.make(); } t.make(); },
    }));
  }
  /** Draw into a target, or onto the screen. */
  begin(t, { clear = [0, 0, 0, 1], face = 0 } = {}) {
    const { gl, now } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, t ? t.into[face] : null);
    gl.viewport(0, 0, t ? t.w : gl.drawingBufferWidth, t ? t.h : gl.drawingBufferHeight);
    if (!t || !clear) return;
    if (t.format) gl.clearBufferfv(gl.COLOR, 0, clear);
    if (t.depth) { if (now.write !== true) { gl.depthMask(true); now.write = true; } gl.clearBufferfv(gl.DEPTH, 0, [1]); }
  }
  /** The target is finished: bring the samples together, make the small sizes, forget what nobody reads. */
  end(t) {
    const { gl } = this;
    if (t.from) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, t.into[0]); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.from);
      gl.blitFramebuffer(0, 0, t.w, t.h, 0, 0, t.w, t.h, gl.COLOR_BUFFER_BIT | (t.z ? gl.DEPTH_BUFFER_BIT : 0), gl.NEAREST);
      gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, t.depth ? [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT] : [gl.COLOR_ATTACHMENT0]);
    } else if (t.depth && !t.z) gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]);
    if (t.mips) { this.bind(0, t.texture); gl.generateMipmap(t.texture.kind); }
  }

  /** Starts compiling at once; the first draw waits for it, or `ready`. */
  program(vertex, fragment, defines = '') {
    const { gl } = this, p = { id: null, uniforms: null, make: () => {
      p.uniforms = null;
      p.parts = [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, 'out vec4 outColor;\n' + fragment]].map(([kind, text]) => { const s = gl.createShader(kind); gl.shaderSource(s, HEAD + defines + text); gl.compileShader(s); return s; });
      p.id = gl.createProgram();
      for (const s of p.parts) gl.attachShader(p.id, s);
      gl.linkProgram(p.id);
    } };
    (this.programs ??= []).push(p);
    return this.keep(p);
  }
  /** How much of the compiling is done, 0..1. Never waits for it. */
  compiled() {
    const { gl, side, programs } = this;
    return side ? programs.filter((p) => p.uniforms || gl.getProgramParameter(p.id, side.COMPLETION_STATUS_KHR)).length / programs.length : 1;
  }
  inspect(p) {
    const { gl } = this;
    if (!gl.getProgramParameter(p.id, gl.LINK_STATUS)) throw new Error('WebGL: ' + [gl.getProgramInfoLog(p.id), ...p.parts.map((s) => gl.getShaderInfoLog(s))].filter(Boolean).join('\n'));
    for (const s of p.parts) gl.deleteShader(s);
    gl.useProgram(p.id); this.now.program = p;
    let unit = 0;
    p.uniforms = Array.from({ length: gl.getProgramParameter(p.id, gl.ACTIVE_UNIFORMS) }, (_, i) => {
      const { name: full, type, size } = gl.getActiveUniform(p.id, i), name = full.replace('[0]', ''), at = gl.getUniformLocation(p.id, full), [n, call] = SEND[type] ?? [];
      if (!n) { gl.uniform1i(at, unit); return { name, unit: unit++ }; }
      return { name, at, n, call, last: new (call.endsWith('iv') ? Int32Array : Float32Array)(n * size).fill(call.endsWith('iv') ? -1 : NaN) };
    });
  }

  /** { index, buffers: [{ data, stride, live, at: [[place, size, type, offset, 'int' or normalized]] }] } */
  geometry({ index = null, buffers = [] }) {
    const { gl } = this, g = { vao: null, index, buffers, type: 0, make: () => {
      g.vao = gl.createVertexArray();
      gl.bindVertexArray(g.vao); this.now.vao = g.vao;
      for (const b of buffers) {
        b.id = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, b.id); gl.bufferData(gl.ARRAY_BUFFER, b.data, b.live ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
        for (const [place, size, type, offset = 0, how = false] of b.at) {
          gl.enableVertexAttribArray(place);
          if (how === 'int') gl.vertexAttribIPointer(place, size, gl[type], b.stride ?? 0, offset); else gl.vertexAttribPointer(place, size, gl[type], how, b.stride ?? 0, offset);
        }
      }
      if (index) { gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW); g.type = index instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT; }
    }, send: (...which) => { for (const k of which) { gl.bindBuffer(gl.ARRAY_BUFFER, buffers[k].id); gl.bufferSubData(gl.ARRAY_BUFFER, 0, buffers[k].data); } } };
    return this.keep(g);
  }

  /**
   * One draw call. m: { program, uniforms, geometry, range: [first, count], copies, points, blend, test, write, cull, offset }.
   * Uniforms are { value } boxes that several things can share.
   */
  draw(m, camera) {
    const { gl, now } = this, p = m.program;
    if (now.program !== p) { gl.useProgram(p.id); now.program = p; }
    if (!p.uniforms) this.inspect(p);
    for (const u of p.uniforms) {
      const own = OWN[u.name], value = own ? camera[own] : m.uniforms[u.name].value;
      if (u.unit !== undefined) this.bind(u.unit, value);
      else if (lay(u.last, value, u.n)) { if (u.n === 16) gl.uniformMatrix4fv(u.at, false, u.last); else gl[u.call](u.at, u.last); }
    }
    const { blend, test = true, write = true, cull = true, offset = false } = m;
    if (now.blend !== blend) { if (blend) { if (!now.blend) gl.enable(gl.BLEND); gl.blendFuncSeparate(...BLEND[blend].map((k) => gl[k])); } else gl.disable(gl.BLEND); now.blend = blend; }
    if (now.test !== test) { test ? gl.enable(gl.DEPTH_TEST) : gl.disable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); now.test = test; }
    if (now.write !== write) { gl.depthMask(write); now.write = write; }
    if (now.cull !== cull) { cull ? gl.enable(gl.CULL_FACE) : gl.disable(gl.CULL_FACE); now.cull = cull; }
    if (now.offset !== offset) { offset ? gl.enable(gl.POLYGON_OFFSET_FILL) : gl.disable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 3); now.offset = offset; }
    const { geometry: g, range, copies = 1 } = m;
    if (now.vao !== g.vao) { gl.bindVertexArray(g.vao); now.vao = g.vao; }
    if (!g.index) gl.drawArraysInstanced(m.points ? gl.POINTS : gl.TRIANGLES, 0, range[1], copies);
    else { const [first, count] = range ?? [0, g.index.length]; gl.drawElementsInstanced(gl.TRIANGLES, count, g.type, first * g.index.BYTES_PER_ELEMENT, copies); }
  }
}

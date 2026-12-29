// Meshes as small as they get. The surface is walked triangle by triangle. Which neighbour comes next, where its
// corner lies, which way it leans and how much light it gets are all guessed from what is already known, and only
// the error of the guess is stored, by an arithmetic coder that learns how wrong the guesses usually are.
// `mesh` does both jobs: given a Reader it unpacks, given the Writer of tools/pack.mjs it packs. Both sides run
// the same lines, so they cannot disagree about a guess.

const BITS = 12, ONE = 1 << BITS, WORD = 64; // chances are counted in 4096ths; no question has more than 64 answers
export const FORM = { BITS, ONE, WORD };

/** Arithmetic decoding by table (rANS): one lookup per answer, however unlikely it is. */
export class Reader {
  constructor(bytes, asks, at = 0) {
    this.bytes = bytes; this.hold = this.have = 0;
    this.r = at + 4;
    this.w = at + (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16));
    this.look = new Uint8Array(asks << BITS); this.odds = new Uint16Array(asks * WORD); this.base = new Uint16Array(asks * WORD);
    for (let k = 0; k < asks; k++) { // how often every answer is given
      if (!this.raw(1)) continue;
      const most = this.raw(6);
      let sum = 0;
      for (let i = 0; i <= most; i++) {
        const n = i === most ? 0 : this.raw(4), odds = i === most ? ONE - sum : n && (1 << (n - 1)) | this.raw(n - 1), o = k * WORD + i;
        this.odds[o] = odds; this.base[o] = sum;
        this.look.fill(i, (k << BITS) + sum, (k << BITS) + sum + odds);
        sum += odds;
      }
    }
    this.x = Int32Array.of(this.word() * 65536 + this.word());
  }
  word() { return this.bytes[this.w++] | (this.bytes[this.w++] << 8); }
  raw(n) {
    while (this.have < n) { this.hold |= this.bytes[this.r++] << this.have; this.have += 8; }
    const v = this.hold & ((1 << n) - 1);
    this.hold >>>= n; this.have -= n;
    return v;
  }
  pick(k) {
    const x = this.x[0], s = x & (ONE - 1), v = this.look[(k << BITS) + s], o = k * WORD + v;
    let y = this.odds[o] * (x >>> BITS) + s - this.base[o];
    if (y < 32768) y = (y << 16) | this.word();
    this.x[0] = y;
    return v;
  }
  /** A whole number: small ones have an answer of their own, big ones a size and the digits after it. */
  int(k) {
    const t = this.pick(k);
    if (t < 7) return t & 1 ? (t + 1) >> 1 : -(t >> 1);
    const u = t - 7, e = (u >> 2) + 1, n = ((2 + ((u >> 1) & 1)) << e) | this.raw(e);
    return u & 1 ? -n : n;
  }
}

/** Two directions square to the unit vector (x, y, z), after Duff et al. */
const frame = (x, y, z, f) => { const s = z < 0 ? -1 : 1, a = -1 / (s + z), b = x * y * a; f[0] = 1 + s * x * x * a; f[1] = s * b; f[2] = -s * x; f[3] = b; f[4] = s + y * y * a; f[5] = -y; f[6] = x; f[7] = y; f[8] = z; };

/** The way every vertex faces if you ask the triangles around it, bigger ones louder. */
function facing(index, of, P, verts) {
  const n = new Float64Array(verts * 3);
  for (let i = 0; i < index.length; i += 3) {
    const a = of[index[i]] * 3, b = of[index[i + 1]] * 3, c = of[index[i + 2]] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (let k = 0; k < 3; k++) { const o = index[i + k] * 3; n[o] += x; n[o + 1] += y; n[o + 2] += z; }
  }
  for (let o = 0; o < n.length; o += 3) {
    const l = Math.sqrt(n[o] * n[o] + n[o + 1] * n[o + 1] + n[o + 2] * n[o + 2]);
    if (l > 0) { n[o] /= l; n[o + 1] /= l; n[o + 2] /= l; } else n[o + 2] = 1;
  }
  return n;
}

// The questions: which way the walk goes on, which vertex of a point, ...
const STEP = 0, SAME = 100, SEED = 116, FLIP = 120, TAG = 122, FAR = 124, NUM = 126, SIZES = 10;
export const asks = ({ soft }) => NUM + (11 + soft.length) * SIZES;

/**
 * head: { tris, points, verts, turn, tags, soft }. A point is a place in space, a vertex is a point with a normal
 * and colours. `turn`: step of a normal; tags: how many small numbers a vertex carries; soft: smooth values, each
 * [step, channel it follows or -1]. Positions come out in steps of the packed grid, normals as unit vectors.
 */
export function mesh(c, { tris, points, verts, turn, tags, soft }, src) {
  const E = tris * 3, I = (n, v = 0) => new Int32Array(n).fill(v);
  const a = I(E), b = I(E), o = I(E), va = I(E), vb = I(E), vo = I(E), after = I(E), before = I(E), stack = I(E), live = new Uint8Array(E); // open edges, a -> b, and the corner behind
  const from = I(points, -1), to = I(points, -1), last = I(points, -1), older = I(verts, -1), of = I(verts), kin = I(verts * 4), index = new Uint32Array(E);
  const P = new Float64Array(points * 3), f = new Float64Array(9), size = new Float64Array(40), tag = Array.from({ length: tags }, () => new Uint8Array(verts));
  let edges = 0, top = 0, next = 0, made = 0, was = 0, same = 3;

  // A number is mostly as big as the ones of its kind before it.
  const num = (j, v) => {
    const s = size[j], r = c.int(NUM + j * SIZES + Math.min(SIZES - 1, 32 - Math.clz32(s * 4)), v);
    size[j] = s * 0.7 + (r < 0 ? -r : r) * 0.3;
    return r;
  };
  const open = (head, link, v) => { let e = head[v]; while (e >= 0 && !live[e]) e = link[e]; return (head[v] = e); };
  const edge = (p, q, r, vp, vq, vr) => { // closes the one that runs against it or waits for a neighbour
    for (let e = open(from, after, q); e >= 0; e = after[e]) if (live[e] && b[e] === p) { live[e] = 0; return; }
    const e = edges++;
    a[e] = p; b[e] = q; o[e] = r; va[e] = vp; vb[e] = vq; vo[e] = vr; live[e] = 1;
    after[e] = from[p]; from[p] = e; before[e] = to[q]; to[q] = e; stack[top++] = e;
  };
  const vertex = (point, how, x, y, z) => {
    const v = made++, k = v * 4;
    of[v] = point; older[v] = last[point]; last[point] = v;
    kin[k] = how; kin[k + 1] = x; kin[k + 2] = y; kin[k + 3] = z;
    src?.made(v);
    let other = 0;
    if (src) for (let j = 0; j < tags; j++) if (src.tag(j) !== (v ? tag[j][x] : 0)) other = 1;
    other = c.pick(TAG, other);
    for (let j = 0; j < tags; j++) tag[j][v] = other ? c.raw(8, src?.tag(j)) : v ? tag[j][x] : 0;
    return v;
  };
  // Which vertex of a point: the one next door, a new one, or another one that is already there.
  const corner = (k, point, hint) => {
    src?.at(k);
    const head = last[point];
    if (head < 0) return -1;
    const id = src ? src.vertex() : 0, w = c.pick(SAME + (hint < 0 ? 8 : 0) + (same & 3) * 2 + (older[head] >= 0 ? 1 : 0), src && (id < 0 ? 1 : id === hint ? 0 : 2));
    same = same << 1 | (w ? 0 : 1);
    if (w < 2) return w ? -1 : hint;
    let n = 0;
    if (src) for (let v = head; v !== id; v = older[v]) n += v !== hint;
    n = c.int(FAR, n);
    for (let v = head; ; v = older[v]) if (v !== hint && !n--) return v;
  };
  const place = (v, x, y, z, j) => { // the error of the guess (x, y, z), measured along the frame f
    let r = 0, s = 0, t = 0;
    if (src) { const q = src.place(), dx = q[0] - x, dy = q[1] - y, dz = q[2] - z; r = Math.round(dx * f[0] + dy * f[1] + dz * f[2]); s = Math.round(dx * f[3] + dy * f[4] + dz * f[5]); t = Math.round(dx * f[6] + dy * f[7] + dz * f[8]); }
    r = num(j, r); s = num(j + 1, s); t = num(j + 2, t);
    P[v * 3] = x + r * f[0] + s * f[3] + t * f[6]; P[v * 3 + 1] = y + r * f[1] + s * f[4] + t * f[7]; P[v * 3 + 2] = z + r * f[2] + s * f[5] + t * f[8];
  };
  // Does the open edge that goes on at q bend back over the gate? 0 no, then wider to narrower.
  const bend = (q, r, x, y, z) => {
    const dx = P[r * 3] - P[q * 3], dy = P[r * 3 + 1] - P[q * 3 + 1], dz = P[r * 3 + 2] - P[q * 3 + 2], l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    if (dx * f[3] + dy * f[4] + dz * f[5] <= 0) return 0;
    const k = (dx * x + dy * y + dz * z) / l;
    return k > 0.7 ? 4 : k > 0.35 ? 3 : k > 0 ? 2 : 1;
  };

  for (let t = 0; t < tris; t++) {
    let p, q, v, vp, vq, vv, step = 0, g = -1;
    while (top) { // the last open edge is the gate through which the walk goes on
      g = stack[top - 1];
      if (!live[g]) { top--; continue; }
      p = a[g]; q = b[g];
      const r = o[g], X = p * 3, Y = q * 3, Z = r * 3;
      let ex = P[Y] - P[X], ey = P[Y + 1] - P[X + 1], ez = P[Y + 2] - P[X + 2];
      const len = Math.sqrt(ex * ex + ey * ey + ez * ez);
      if (len > 0) { ex /= len; ey /= len; ez /= len; } else ex = 1;
      const wx = P[Z] - P[X], wy = P[Z + 1] - P[X + 1], wz = P[Z + 2] - P[X + 2], along = wx * ex + wy * ey + wz * ez;
      let hx = along * ex - wx, hy = along * ey - wy, hz = along * ez - wz;
      const high = Math.sqrt(hx * hx + hy * hy + hz * hz);
      if (high > 1e-6) { hx /= high; hy /= high; hz /= high; } else { frame(ex, ey, ez, f); hx = f[0]; hy = f[1]; hz = f[2]; }
      f[0] = ex; f[1] = ey; f[2] = ez; f[3] = hx; f[4] = hy; f[5] = hz;
      f[6] = ey * hz - ez * hy; f[7] = ez * hx - ex * hz; f[8] = ex * hy - ey * hx;
      const right = open(from, after, q), left = open(to, before, p);
      const br = right < 0 ? 0 : bend(q, b[right], -ex, -ey, -ez), bl = left < 0 ? 0 : bend(p, a[left], ex, ey, ez);
      const x = STEP + (was * 5 + br) * 5 + bl;
      step = src ? src.across(p, q, right < 0 ? -1 : b[right], left < 0 ? -1 : a[left]) : 0; // 0 new, 1 right, 2 left, 3 border, 4 far
      step = c.pick(x, step);
      was = step > 2 ? 3 : step;
      if (step === 3) { live[g] = 0; continue; }
      src?.at(2);
      if (step === 0) {
        v = next++;
        const e = len - along; // the corner behind the gate, turned over
        src?.point(v);
        place(v, P[X] + ex * e + hx * high, P[X + 1] + ey * e + hy * high, P[X + 2] + ez * e + hz * high, 0);
      } else v = step === 1 ? b[right] : step === 2 ? a[left] : next - 1 - c.int(FAR + 1, src && next - 1 - src.old());
      vq = corner(0, q, vb[g]); if (vq < 0) vq = vertex(q, 0, vb[g], 0, 0);
      vp = corner(1, p, va[g]); if (vp < 0) vp = vq !== vb[g] ? vertex(p, 3, va[g], vq, vb[g]) : vertex(p, 0, va[g], 0, 0);
      const flat = vq === vb[g] && vp === va[g], hint = step === 1 ? vb[right] : step === 2 ? va[left] : -1;
      vv = step ? corner(2, v, hint) : -1;
      if (vv < 0) { src?.at(2); vv = vertex(v, flat ? 1 : 2, vp, vq, vo[g]); }
      break;
    }
    if (!top) { // a new piece of the surface
      src?.seed();
      f.set([1, 0, 0, 0, 1, 0, 0, 0, 1]);
      const id = [0, 1, 2].map((k) => {
        src?.at(k);
        const old = src ? src.old() : 0;
        if (next && !c.pick(SEED + k, +(old < 0))) return next - 1 - c.int(FAR + 1, next - 1 - old);
        src?.point(next);
        const g = next ? next * 3 - 3 : 0;
        place(next, next ? P[g] : 0, next ? P[g + 1] : 0, next ? P[g + 2] : 0, k ? 6 : 3);
        return next++;
      });
      [q, p, v] = id;
      [vq, vp, vv] = id.map((x, k) => { const h = last[x] < 0 ? -1 : corner(k, x, last[x]); if (h >= 0) return h; src?.at(k); return vertex(x, 0, last[x] >= 0 ? last[x] : Math.max(made - 1, 0), 0, 0); });
      was = 3;
    }
    index[t * 3] = vq; index[t * 3 + 1] = vp; index[t * 3 + 2] = vv;
    edge(q, p, v, vq, vp, vv); edge(v, q, p, vv, vq, vp); edge(p, v, q, vp, vv, vq);
  }

  // Normals: how far they lean away from what the triangles say.
  const N = facing(index, of, P, verts);
  for (let i = 0; i < verts; i++) {
    const k = i * 3;
    frame(N[k], N[k + 1], N[k + 2], f);
    let x = 0, y = 0;
    const n = src?.normal(i);
    if (c.pick(FLIP, src && +(n[0] * f[6] + n[1] * f[7] + n[2] * f[8] < 0))) for (let j = 0; j < 9; j++) f[j] = -f[j];
    if (src) { const w = Math.sqrt(Math.max(1e-6, (1 + n[0] * f[6] + n[1] * f[7] + n[2] * f[8]) / 2)) * turn; x = Math.round((n[0] * f[0] + n[1] * f[1] + n[2] * f[2]) / w); y = Math.round((n[0] * f[3] + n[1] * f[4] + n[2] * f[5]) / w); }
    x = num(9, x) * turn; y = num(10, y) * turn;
    const d = Math.min(4, x * x + y * y), w = Math.sqrt(1 - d / 4), z = 1 - d / 2;
    N[k] = f[0] * x * w + f[3] * y * w + f[6] * z; N[k + 1] = f[1] * x * w + f[4] * y * w + f[7] * z; N[k + 2] = f[2] * x * w + f[5] * y * w + f[8] * z;
  }

  // Light and shade, smooth over the surface.
  const S = soft.map(() => new Uint8Array(verts)), miss = I(soft.length);
  for (let i = 0; i < verts; i++) {
    const k = i * 4, how = kin[k], x = kin[k + 1], y = kin[k + 2], z = kin[k + 3];
    for (let j = 0; j < soft.length; j++) {
      const s = S[j], [unit, like] = soft[j];
      let g = i ? s[x] : 0;
      if (how === 1) g = (g + s[y]) * 0.675 - s[z] * 0.35; else if (how === 2) g = (g + s[y]) / 2; else if (how === 3) g += s[y] - s[z];
      if (like >= 0) g += miss[like];
      g = Math.max(0, Math.min(255, Math.floor(g + 0.5)));
      const r = num(11 + j, src && Math.round((src.soft(i, j) - g) / unit));
      s[i] = Math.max(0, Math.min(255, g + r * unit));
      miss[j] = s[i] - (like >= 0 ? g - miss[like] : g);
    }
  }
  return { index, of, P, N, tags: tag, soft: S };
}

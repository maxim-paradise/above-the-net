// Packs the meshes that model/build_g1.py and gym/build_gym.py leave in their `raw` folders: node tools/pack.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { FORM, Reader, asks, mesh } from '../src/view/pack.js';

/** The other half of Reader. It has to know all answers before it can write the first one. */
export class Writer {
  constructor(asks) { this.asks = asks; this.said = []; this.bits = []; }
  raw(n, v) { this.bits.push([n, v]); return v; }
  pick(k, v) { this.said.push(k * FORM.WORD + v); return v; }
  int(k, v) {
    const n = Math.abs(v), less = v < 0 ? 1 : 0;
    if (n < 4) { this.pick(k, n ? n * 2 - 1 + less : 0); return v; }
    const e = 30 - Math.clz32(n);
    this.pick(k, 7 + (e - 1) * 4 + ((n >> e) & 1) * 2 + less); this.raw(e, n & ((1 << e) - 1));
    return v;
  }
  end() {
    const { asks, said } = this, { BITS, ONE, WORD } = FORM, count = new Float64Array(asks * WORD), odds = new Int32Array(asks * WORD), base = new Int32Array(asks * WORD), head = [];
    for (const s of said) count[s]++;
    for (let k = 0; k < asks; k++) {
      const c = count.subarray(k * WORD, (k + 1) * WORD), all = c.reduce((a, b) => a + b);
      head.push([1, all ? 1 : 0]);
      if (!all) continue;
      const most = c.findLastIndex((x) => x > 0), o = odds.subarray(k * WORD, (k + 1) * WORD);
      c.forEach((x, i) => (o[i] = x && Math.max(1, Math.round((x / all) * ONE))));
      // Bring the sum to ONE where it costs the least.
      for (let d = ONE - o.reduce((a, b) => a + b); d; ) {
        let best = -1, cost = Infinity;
        for (let i = 0; i <= most; i++) if (c[i] && (d > 0 || o[i] > 1)) { const x = c[i] * Math.log2(o[i] / (o[i] + Math.sign(d))); if (x < cost) { cost = x; best = i; } }
        o[best] += Math.sign(d); d -= Math.sign(d);
      }
      head.push([6, most]);
      for (let i = 0, sum = 0; i <= most; i++) {
        base[k * WORD + i] = sum; sum += o[i];
        if (i < most) { const n = 32 - Math.clz32(o[i]); head.push([4, n === 13 ? 0 : n]); if (n > 1) head.push([n - 1, o[i] & ((1 << (n - 1)) - 1)]); }
      }
    }
    const words = [];
    let x = 32768;
    for (let i = said.length - 1; i >= 0; i--) {
      const f = odds[said[i]];
      if (x >= f * 2 ** (31 - BITS)) { words.push(x & 65535); x = Math.floor(x / 65536); }
      x = Math.floor(x / f) * ONE + (x % f) + base[said[i]];
    }
    words.push(x & 65535, Math.floor(x / 65536));
    const out = [];
    let hold = 0, have = 0;
    for (const [n, v] of [...head, ...this.bits]) { hold += v * 2 ** have; have += n; while (have >= 8) { out.push(hold % 256); hold = Math.floor(hold / 256); have -= 8; } }
    if (have) out.push(hold);
    const at = out.length + 4;
    this.size = { tables: head.reduce((a, [n]) => a + n, 0) / 8, raw: this.bits.reduce((a, [n]) => a + n, 0) / 8, words: words.length * 2 };
    return Uint8Array.from([at & 255, (at >> 8) & 255, at >> 16, 0, ...out, ...words.reverse().flatMap((w) => [w & 255, w >> 8])]);
  }
}

/** Answers the questions of `mesh` from a finished mesh. All arrays by vertex; pos in steps of the packed grid. */
export class Source {
  constructor({ index, pos, nrm, tags = [], soft = [] }) {
    // Weld: vertices that agree in everything are one, places that agree are one point.
    const spot = new Map(), all = new Map(), one = new Int32Array(pos.length / 3);
    this.where = []; this.pointOf = []; this.list = [];
    for (let i = 0; i < one.length; i++) {
      const p = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]], a = p.map(Math.round).join() + '|' + (tags[0]?.[i] ?? ''), b = a + '|' + [nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2], ...tags.map((t) => t[i]), ...soft.map((t) => t[i])].join();
      if (!spot.has(a)) { spot.set(a, this.where.length); this.where.push(p); }
      if (!all.has(b)) { all.set(b, this.list.length); this.list.push(i); this.pointOf.push(spot.get(a)); }
      one[i] = all.get(b);
    }
    Object.assign(this, { nrm, tags, softs: soft });
    this.tris = [];
    for (let i = 0; i < index.length; i += 3) {
      const t = [one[index[i]], one[index[i + 1]], one[index[i + 2]]], [x, y, z] = t.map((v) => this.pointOf[v]);
      if (x !== y && y !== z && x !== z) this.tris.push(t); // flat ones cannot be seen
    }
    const used = new Set(this.tris.flat());
    this.verts = used.size; this.points = new Set([...used].map((v) => this.pointOf[v])).size;
    this.by = new Map();
    this.tris.forEach((t, i) => t.forEach((v, k) => { const e = this.pointOf[v] * 1e6 + this.pointOf[t[(k + 1) % 3]]; this.by.has(e) ? this.by.get(e).push([i, k]) : this.by.set(e, [[i, k]]); }));
    this.done = new Uint8Array(this.tris.length); this.first = 0;
    this.newPoint = new Int32Array(this.where.length).fill(-1); this.oldPoint = [];
    this.newVertex = new Int32Array(this.list.length).fill(-1); this.order = [];
  }
  seed() { while (this.done[this.first]) this.first++; this.now = this.tris[this.first]; this.done[this.first] = 1; }
  across(p, q, right, left) {
    const all = (this.by.get(this.oldPoint[q] * 1e6 + this.oldPoint[p]) ?? []).filter(([i]) => !this.done[i]);
    if (!all.length) return 3;
    const [i, k] = all[0], t = this.tris[i];
    this.done[i] = 1; this.now = [t[k], t[(k + 1) % 3], t[(k + 2) % 3]];
    const v = this.newPoint[this.pointOf[this.now[2]]];
    return v < 0 ? 0 : v === right ? 1 : v === left ? 2 : 4;
  }
  at(k) { this.v = this.now[k]; }
  old() { return this.newPoint[this.pointOf[this.v]]; }
  point(n) { const p = this.pointOf[this.v]; this.newPoint[p] = n; this.oldPoint[n] = p; }
  place() { return this.where[this.pointOf[this.v]]; }
  vertex() { return this.newVertex[this.v]; }
  made(n) { this.newVertex[this.v] = n; this.order[n] = this.list[this.v]; }
  tag(j) { return this.tags[j][this.list[this.v]]; }
  normal(i) { const o = this.order[i] * 3, { nrm: n } = this, l = Math.hypot(n[o], n[o + 1], n[o + 2]) || 1; return [n[o] / l, n[o + 1] / l, n[o + 2] / l]; }
  soft(i, j) { return this.softs[j][this.order[i]]; }
}

const root = new URL('..', import.meta.url), json = (f) => JSON.parse(readFileSync(new URL(f, root), 'utf8'));
const part = (blob, Type, at, n) => new Type(blob.buffer.slice(blob.byteOffset + at, blob.byteOffset + at + n * Type.BYTES_PER_ELEMENT));
const column = (a, wide, c) => Uint8Array.from({ length: a.length / wide }, (_, i) => a[i * wide + c]);

/** Pack one mesh and make sure that it can be read again. */
function pack(name, m, { grid, turn, soft }) {
  const from = new Source({ ...m, pos: Float64Array.from(m.pos, (x) => x / grid) }), head = { tris: from.tris.length, points: from.points, verts: from.verts, grid, turn, tags: m.tags.length, soft };
  const w = new Writer(asks(head)), a = mesh(w, head, from), bytes = w.end(), b = mesh(new Reader(bytes, asks(head)), head);
  for (const [k, x] of Object.entries(a)) for (const [i, y] of (Array.isArray(x) ? x : [x]).entries()) if ((Array.isArray(b[k]) ? b[k][i] : b[k]).some((v, j) => v !== y[j])) throw new Error(`${name}: ${k} does not come back`);
  console.log(`${name}: ${head.tris} triangles, ${head.verts} vertices, ${bytes.length} bytes`);
  return { head, bytes };
}
/** Several meshes in one file; every head learns where its mesh starts. Returns the size of the file. */
function file(name, parts) {
  let at = 0;
  for (const p of parts) { p.head.at = at; at += p.bytes.length; }
  writeFileSync(new URL(name, root), Buffer.concat(parts.map((p) => p.bytes)));
  return at;
}

if (process.argv[1] && import.meta.url === new URL('file://' + encodeURI(process.argv[1])).href) {
  // Robot: level 0 in a file of its own, because only big screens ever ask for it.
  const g1 = json('model/raw/g1.json'), blob = readFileSync(new URL('model/raw/g1.bin', root));
  const levels = g1.lods.map((l, i) => {
    const n = l.verts, pos = part(blob, Int16Array, l.pos, n * 3), tag = part(blob, Uint8Array, l.meta, n * 3), index = part(blob, l.wide ? Uint32Array : Uint16Array, l.idx, l.tris * 3);
    // Occlusion was sampled with 128 rays: even out the noise between neighbours.
    const ao = column(tag, 3, 2), sum = new Float64Array(n), all = new Float64Array(n);
    for (let t = 0; t < index.length; t += 3) for (let k = 0; k < 3; k++) {
      const x = index[t + k], y = index[t + (k + 1) % 3], w = 1 / (160 + Math.hypot(...[0, 1, 2].map((c) => pos[x * 3 + c] - pos[y * 3 + c])));
      sum[x] += ao[y] * w; all[x] += w; sum[y] += ao[x] * w; all[y] += w;
    }
    const m = { index, pos, nrm: part(blob, Int8Array, l.nrm, n * 3), tags: [column(tag, 3, 0), column(tag, 3, 1)], soft: [ao.map((v, x) => (all[x] ? Math.round((v + sum[x] / all[x]) / 2) : v))] };
    return pack(`g1, level ${i}`, m, [{ grid: 8, turn: 0.02, soft: [[10, -1]] }, { grid: 16, turn: 0.025, soft: [[10, -1]] }, { grid: 16, turn: 0.03, soft: [[12, -1]] }][i]);
  });
  const files = { far: file('model/g1.bin', levels.slice(1)), near: file('model/g1-near.bin', levels.slice(0, 1)) };
  writeFileSync(new URL('model/g1.json', root), JSON.stringify({ ...g1, files, lods: levels.map((l, i) => ({ file: i ? 'far' : 'near', ...l.head })) }));

  // Hall: green of every light first, red and blue follow it in bigger steps.
  const { at, verts: n, wide, floor, walls, cast, ...gym } = json('gym/raw/gym.json'), hall = readFileSync(new URL('gym/raw/gym.bin', root));
  const light = part(hall, Uint8Array, at.light, n * 12), uv = part(hall, Uint8Array, at.uv, n * 4), index = part(hall, wide ? Uint32Array : Uint16Array, at.idx, floor[1] + walls[1] + cast[1]);
  const throws = new Uint8Array(n);
  for (let i = cast[0]; i < cast[0] + cast[1]; i++) throws[index[i]] = 1;
  for (let i = 0; i < cast[0]; i++) if (throws[index[i]]) throw new Error('a corner belongs to a prop and to the room');
  const m = { index, pos: part(hall, Int16Array, at.pos, n * 3), nrm: part(hall, Int8Array, at.nrm, n * 3), tags: [part(hall, Uint8Array, at.mat, n), throws, ...[0, 1, 2, 3].map((c) => column(uv, 4, c))], soft: Array.from({ length: 12 }, (_, c) => column(light, 12, c - (c % 3) + [1, 0, 2][c % 3])) };
  const packed = pack('gym', m, { grid: 2, turn: 0.02, soft: Array.from({ length: 12 }, (_, c) => (c % 3 ? [8, c - (c % 3)] : [3, -1])) });
  const size = file('gym/gym.bin', [packed]);
  writeFileSync(new URL('gym/gym.json', root), JSON.stringify({ ...gym, pack: { ...packed.head, size } }) + '\n');
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Reader, asks, mesh } from '../src/view/pack.js';
import { Source, Writer } from '../tools/pack.mjs';

const at = (f) => new URL('../' + f, import.meta.url), g1 = JSON.parse(readFileSync(at('model/g1.json'), 'utf8')), gym = JSON.parse(readFileSync(at('gym/gym.json'), 'utf8'));
const shipped = [...g1.lods.map((head, i) => [`robot, level ${i}`, i ? 'model/g1.bin' : 'model/g1-near.bin', head]), ['hall', 'gym/gym.bin', gym.pack]];

for (const [name, file, head] of shipped) test(`the ${name} unpacks into a sound mesh`, () => {
  const { index, of, P, N, tags, soft } = mesh(new Reader(readFileSync(at(file)), asks(head), head.at), head);
  assert.equal(index.length, head.tris * 3);
  assert.equal(of.length, head.verts);
  assert.equal(P.length, head.points * 3);
  assert.equal(tags.length, head.tags);
  assert.equal(soft.length, head.soft.length);
  let flat = 0, turned = 0;
  const used = new Uint8Array(head.verts), p = (i, c) => P[of[index[i]] * 3 + c];
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t], index[t + 1], index[t + 2]];
    assert.ok(a !== b && b !== c && c !== a && Math.max(a, b, c) < head.verts);
    used[a] = used[b] = used[c] = 1;
    const u = [0, 1, 2].map((k) => p(t + 1, k) - p(t, k)), v = [0, 1, 2].map((k) => p(t + 2, k) - p(t, k));
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    if (Math.hypot(...n) < 1e-6) flat++;
    else if (n[0] * N[a * 3] + n[1] * N[a * 3 + 1] + n[2] * N[a * 3 + 2] < 0) turned++;
  }
  assert.ok(used.every(Boolean), 'a vertex belongs to no triangle');
  assert.ok(flat < head.tris * 0.01, `${flat} triangles have no area`);
  assert.ok(turned < head.tris * 0.05, `${turned} triangles face away from their normal`);
  for (let i = 0; i < head.verts * 3; i += 3) assert.ok(Math.abs(Math.hypot(N[i], N[i + 1], N[i + 2]) - 1) < 1e-3);
});

test('a mesh survives the trip through the packer', () => {
  // A bumpy sheet with a hole, a seam of tags and a lamp's glow.
  const n = 24, pos = [], nrm = [], tag = [], glow = [], index = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    pos.push(i * 40, j * 40, Math.round(60 * Math.sin(i / 3) * Math.cos(j / 4))); nrm.push(0, 0, 127); tag.push(i > 11 ? 3 : 1); glow.push(Math.round(120 + 100 * Math.sin(i / 5 + j / 7)));
    if (i < n && j < n && !(i > 8 && i < 12 && j > 8 && j < 12)) { const a = j * (n + 1) + i; index.push(a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1); }
  }
  // Leave out the corners in the middle of the hole: a mesh has no unused vertices.
  const keep = [...new Set(index)].sort((a, b) => a - b), to = new Map(keep.map((v, i) => [v, i])), pick = (a, wide = 1) => keep.flatMap((v) => a.slice(v * wide, v * wide + wide));
  const from = new Source({ index: Uint16Array.from(index, (v) => to.get(v)), pos: Float64Array.from(pick(pos, 3)), nrm: Int8Array.from(pick(nrm, 3)), tags: [Uint8Array.from(pick(tag))], soft: [Uint8Array.from(pick(glow))] });
  const head = { tris: from.tris.length, points: from.points, verts: from.verts, turn: 0.02, tags: 1, soft: [[4, -1]] };
  const w = new Writer(asks(head)), a = mesh(w, head, from), bytes = w.end(), b = mesh(new Reader(bytes, asks(head)), head);
  assert.deepEqual([...b.index], [...a.index]);
  assert.deepEqual([...b.P], [...a.P]);
  assert.deepEqual([...b.tags[0]], [...a.tags[0]]);
  assert.deepEqual([...b.soft[0]], [...a.soft[0]]);
  assert.ok(bytes.length < 0.35 * (index.length * 2 + keep.length * 11), `${bytes.length} bytes`);
});

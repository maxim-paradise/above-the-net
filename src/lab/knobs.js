// What an engineer may change in the lab. One list for everybody: the panel draws it, links carry it, tests walk
// through it. Every value passes `fit` on its way in, and lab/live.c stops it once more on the other side.
export const KNOBS = [
  { id: 'gravity', group: 'World', name: 'Gravity', lo: 7, hi: 12, step: 0.01, as: 9.81, say: (v) => `${v.toFixed(2)} m/s²` },
  { id: 'air', group: 'World', name: 'Air on the ball', lo: 0, hi: 4, step: 0.05, as: 1, say: (v) => (v ? `${v.toFixed(2)} ×` : 'none') },
  { id: 'grip', group: 'World', name: 'Floor grip', lo: 0.25, hi: 1.2, step: 0.01, as: 0.8, say: (v) => `µ ${v.toFixed(2)}` },
  { id: 'ball', group: 'World', name: 'Ball weight', lo: 0.18, hi: 0.4, step: 0.005, as: 0.27, say: (v) => `${Math.round(v * 1000)} g` },
  { id: 'load', group: 'Robot', name: 'Backpack', lo: 0, hi: 6, step: 0.1, as: 0, say: (v) => (v ? `${v.toFixed(1)} kg` : 'none') },
  { id: 'strength', group: 'Robot', name: 'Motor strength', lo: 0.3, hi: 1.3, step: 0.01, as: 1, say: (v) => `${Math.round(v * 100)}%` },
  { id: 'delay', group: 'Robot', name: 'Reaction delay', lo: 0, hi: 4, step: 1, as: 0, say: (v) => `${v * 20} ms` },
  { id: 'noise', group: 'Robot', name: 'Sensor noise', lo: 0, hi: 4, step: 0.05, as: 0, say: (v) => (v ? `${v.toFixed(2)} ×` : 'none') },
  { id: 'share', group: 'Network', name: 'Say of the network', lo: 0, hi: 1, step: 0.01, as: 1, say: (v) => `${Math.round(v * 100)}%` },
  { id: 'support', group: 'Network', name: "Coach's torques", lo: 0, hi: 1, step: 0.01, as: 1, say: (v) => `${Math.round(v * 100)}%` },
  { id: 'lesion', group: 'Network', name: 'Neurons switched off', lo: 0, hi: 0.9, step: 0.01, as: 0, say: (v) => `${Math.round(v * 100)}%` },
  { id: 'eyes', group: 'Network', name: 'Sees the ball', lo: 0, hi: 1, step: 1, as: 1, say: (v) => (v ? 'yes' : 'no') },
  { id: 'bits', group: 'Network', name: 'Bits per weight', lo: 2, hi: 8, step: 1, as: 8, say: (v) => `${v}`, page: true }, // the page does this one while it unpacks the network
];
const BY = Object.fromEntries(KNOBS.map((k) => [k.id, k]));

/** The nearest value that is allowed. Nonsense becomes the value the robots were trained with. */
export function fit(id, value) {
  const { lo, hi, step, as } = BY[id], v = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, +(lo + Math.round((v - lo) / step) * step).toFixed(4))) : as;
}
export const trained = () => Object.fromEntries(KNOBS.map((k) => [k.id, k.as]));
export const changed = (set) => KNOBS.filter((k) => Math.abs(set[k.id] - k.as) > 1e-9);

/** Settings as a piece of a link: only what differs, e.g. `gravity=8.5&delay=2`. Whatever a link says goes through `fit`. */
export const write = (set) => changed(set).map((k) => `${k.id}=${set[k.id]}`).join('&');
export function read(text) {
  const set = trained();
  for (const [id, v] of new URLSearchParams(text)) if (Object.hasOwn(BY, id)) set[id] = fit(id, v);
  return set;
}
/** Hand the settings to a simulator. */
export const apply = (L, set) => KNOBS.filter((k) => !k.page).forEach((k, i) => L.set(i, set[k.id]));

/** How sure can one be of `on` out of `balls`? Wilson's interval, 95 %. */
export function between(on, balls) {
  if (!balls) return [0, 1];
  const z = 1.96, p = on / balls, d = 1 + (z * z) / balls, m = (p + (z * z) / (2 * balls)) / d, w = (z / d) * Math.sqrt((p * (1 - p)) / balls + (z * z) / (4 * balls * balls));
  return [Math.max(0, m - w), Math.min(1, m + w)];
}

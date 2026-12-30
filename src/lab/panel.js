// The control room: for people who want to know why it works, and when it stops working. The lab works without it.
import { apply, between, changed, fit, KNOBS, trained } from './knobs.js';
import Worker_ from './worker.js?worker&inline';
import { Bench } from './bench.js';
import { engine } from './practice.js';

const NAME = { pass: 'Receive', set: 'Set', spike: 'Spike', serve: 'Serve' }, SECONDS = 6, HZ = 50, PATIENCE = 25000;
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const percent = (x) => `${(100 * x).toFixed(x > 0.0995 && x < 0.9995 ? 0 : 1)}%`;

export class Panel {
  /** `lab`: the lab itself. `files`: { model, fast, plain, nets }, for benches in other threads. */
  constructor(root, lab, files, { sweep = {}, stages }) {
    // The exam knows one more point of every hill: the setting of the training.
    for (const [skill, knobs] of Object.entries(sweep)) for (const k of KNOBS) { const list = knobs[k.id]; if (list && !list.some(([v]) => Math.abs(v - k.as) < 1e-6)) knobs[k.id] = [...list, [k.as, ...stages.at(-1).exam[skill].slice(0, 2)]].sort((a, b) => a[0] - b[0]); }
    Object.assign(this, { root, lab, files, sweep, set: lab.set, rows: {}, open: false, job: null, traces: { load: new Float32Array(SECONDS * HZ), hit: new Float32Array(SECONDS * HZ) }, seen: 0, was: { think: 0, move: 0, ticks: 0, t: 0 } });
    const groups = {};
    for (const k of KNOBS) {
      const value = el('output'), input = el('input', k.hi - k.lo === k.step ? { type: 'checkbox' } : { type: 'range', min: k.lo, max: k.hi, step: k.step });
      input.id = `knob-${k.id}`; input.setAttribute('aria-label', k.name);
      input.addEventListener('input', () => this.turn(k.id, input.type === 'checkbox' ? +input.checked : input.valueAsNumber));
      value.title = 'Back to how it was trained'; value.onclick = (e) => { e.preventDefault(); this.turn(k.id, k.as); };
      const row = el('label', { className: 'knob', htmlFor: input.id }, el('span', { textContent: k.name }), value, input);
      if (input.type === 'range' && Object.values(sweep).some((s) => s[k.id])) row.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path /></svg>');
      if (input.type === 'range') row.style.setProperty('--as', `${((k.as - k.lo) / (k.hi - k.lo)) * 100}%`);
      this.rows[k.id] = { row, value, input };
      (groups[k.group] ??= el('section', {}, el('h3', { textContent: k.group }))).append(row);
    }
    this.scope = el('canvas', { width: 660, height: 200 });
    this.facts = el('dl', { className: 'facts' });
    this.balls = el('select', {}, ...[100, 400, 1000, 3000].map((n) => el('option', { value: n, textContent: `${n.toLocaleString('en')} balls`, selected: n === 400 })));
    this.balls.setAttribute('aria-label', 'How many balls');
    this.start = el('button', { type: 'button', className: 'main', textContent: 'Run the test', onclick: () => (this.job ? this.cancel() : this.run()) });
    this.bar = el('progress', { max: 1, value: 0, hidden: true });
    this.results = el('tbody');
    this.reset = el('button', { type: 'button', className: 'plain', textContent: 'As trained', onclick: () => this.all(trained()) });
    this.link = el('button', { type: 'button', className: 'plain', textContent: 'Copy link', onclick: () => this.copy() });
    root.append(
      el('header', {}, el('h2', { textContent: 'Control room' }), this.reset, this.link),
      ...(Object.keys(sweep).length ? [el('p', { className: 'legend', textContent: 'The hills behind the sliders: balls on target after all practice, from stop to stop.' })] : []),
      el('section', { className: 'watch' }, this.scope, this.facts),
      ...Object.values(groups),
      el('section', {}, el('h3', { textContent: 'Test bench' }), el('p', { textContent: 'The same new balls for every setting, without pictures, as fast as your computer can.' }), el('div', { className: 'row' }, this.balls, this.start), this.bar,
        el('table', {}, el('thead', { innerHTML: '<tr><th>Setting</th><th>On target</th><th>Falls</th></tr>' }), this.results)));
    root.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.draw();
  }
  show(on = !this.open) { this.open = on; this.root.hidden = !on; if (on) { this.draw(); this.root.scrollTop = 0; } else this.cancel(); }
  turn(id, value) { this.all({ ...this.set, [id]: fit(id, value) }); }
  all(set) { this.set = set; this.lab.change(set); this.draw(); }
  draw() {
    for (const k of KNOBS) { const { row, value, input } = this.rows[k.id], v = this.set[k.id]; value.textContent = k.say(v); if (input.type === 'checkbox') input.checked = v > 0.5; else if (input.valueAsNumber !== v) input.value = v; row.classList.toggle('off', Math.abs(v - k.as) > 1e-9); }
    this.reset.disabled = !changed(this.set).length;
    this.hills();
  }
  /** Behind every slider: how many balls the last stage plays on target from stop to stop, measured by lab/grade.mjs. */
  hills() {
    const { skill } = this.lab;
    if (this.hill === skill || !this.sweep[skill]) return;
    this.hill = skill;
    for (const k of KNOBS) {
      const list = this.sweep[skill][k.id], path = this.rows[k.id].row.querySelector('path');
      if (path && list) path.setAttribute('d', `M0 100L${list.map(([v, balls, on]) => `${(100 * (v - k.lo)) / (k.hi - k.lo)} ${100 - (100 * on) / balls}`).join('L')}L100 100Z`);
    }
  }
  async copy() {
    const done = await navigator.clipboard?.writeText(this.lab.link()).then(() => true, () => false);
    this.link.textContent = done ? 'Copied' : 'Not allowed here'; setTimeout(() => (this.link.textContent = 'Copy link'), 1600);
  }

  // ---------------------------------------------------------------- what the robot does right now
  /** After every picture. Reads what the simulator measured, at most fifty times a second. */
  tick(hall) {
    if (!this.open) return;
    const p = hall.pupils[hall.count - 1], { load, hit } = this.traces;
    if (hall.tick !== this.seen) {
      const n = Math.min(hall.tick - this.seen, 8); this.seen = hall.tick;
      let sum = 0; for (let j = 0; j < 29; j++) sum = Math.max(sum, Math.abs(p.now[45 + j]));
      for (const [t, v] of [[load, sum], [hit, p.peak ?? 0]]) { t.copyWithin(0, n); t.fill(v, t.length - n); }
      p.peak = 0;
      this.paint();
    }
    const { cost } = hall, now = performance.now(), { was } = this;
    if (now - was.t < 500) return;
    const ticks = cost.ticks - was.ticks || 1, n = hall.count, think = (cost.think - was.think) / ticks / n, move = (cost.move - was.move) / ticks / n;
    const mb = hall.L.memory.buffer.byteLength / 2 ** 20;
    if (was.t) this.facts.innerHTML = `<div><dt>Network</dt><dd>${Math.round(think * 1000)} µs</dd></div><div><dt>Physics</dt><dd>${Math.round(move * 1000)} µs</dd></div><div><dt>Of a tick</dt><dd>${((100 * (think + move)) / 20).toFixed(1)}%</dd></div><div><dt>Memory</dt><dd>${mb.toFixed(1)} MB</dd></div>`;
    this.was = { ...cost, t: now };
  }
  paint() {
    const c = this.scope.getContext('2d'), { width: w, height: h } = this.scope, { load, hit } = this.traces, n = load.length;
    c.clearRect(0, 0, w, h);
    c.font = "600 26px 'Sofia', sans-serif"; c.textBaseline = 'top'; c.lineJoin = 'round';
    c.strokeStyle = 'rgba(246,234,208,0.25)'; c.lineWidth = 2; c.setLineDash([6, 8]); c.beginPath(); c.moveTo(0, h * 0.2); c.lineTo(w, h * 0.2); c.stroke(); c.setLineDash([]);
    const line = (t, scale, colour, area) => { c.beginPath(); for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * w, y = h - 2 - Math.min(1.24, t[i] / scale) * h * 0.8; if (i) c.lineTo(x, y); else c.moveTo(x, y); } if (area) { c.lineTo(w, h); c.lineTo(0, h); c.fillStyle = colour; c.fill(); } else { c.strokeStyle = colour; c.lineWidth = 3; c.stroke(); } };
    line(hit, 1200, '#e8481c', true); line(load, 1, '#f6ead0', false);
    c.fillStyle = 'rgba(246,234,208,0.85)'; c.fillText('hardest working motor, line at its limit', 0, 0);
    const top = Math.max(...hit); if (top > 20) { c.fillStyle = '#ff8a5c'; c.textAlign = 'right'; c.fillText(`ball ${Math.round(top)} N`, w, 0); c.textAlign = 'left'; }
  }

  // ---------------------------------------------------------------- the test bench
  /** Share the balls out among a few threads. Without threads the page does it in the gaps between two pictures. */
  async run() {
    const { skill, stage } = this.lab, balls = +this.balls.value, set = { ...this.set }, job = (this.job = { threads: [], scores: [], stop: false });
    this.start.textContent = 'Stop'; this.bar.hidden = false; this.bar.value = 0;
    const n = Math.max(1, Math.min(4, (navigator.hardwareConcurrency ?? 4) - 2)), share = (i) => Math.floor((balls * (i + 1)) / n) - Math.floor((balls * i) / n), from = (i) => 50000 + Math.floor((balls * i) / n);
    const part = (i) => ({ kind: skill, net: stage, balls: share(i), from: from(i), set }), begun = performance.now();
    const sum = () => job.scores.reduce((a, s) => { for (const k in s) a[k] = (a[k] ?? 0) + s[k]; return a; }, { balls: 0, on: 0, falls: 0 });
    const note = (i, score) => { job.scores[i] = { ...score }; this.bar.value = Math.min(1, sum().balls / balls); };
    try {
      const inThread = (i) => new Promise((ok, no) => {
        const t = new Worker_(); let alarm;
        const alive = () => { clearTimeout(alarm); alarm = setTimeout(() => no(new Error('no answer')), PATIENCE); };
        job.threads.push(t); job.halt = () => no(new Error('stopped')); alive();
        t.onmessage = ({ data: d }) => { if (d.error) { clearTimeout(alarm); no(new Error(d.error)); return; } alive(); note(i, d.score); if (d.done) { clearTimeout(alarm); ok(); } };
        t.onerror = (e) => { clearTimeout(alarm); e.preventDefault?.(); no(new Error('no threads')); };
        t.postMessage({ ...this.files, job: part(i) });
      });
      await Promise.all(Array.from({ length: n }, (_, i) => inThread(i))).catch(async (e) => {
        job.threads.forEach((t) => t.terminate());
        if (job.stop || e.message !== 'no threads') throw e;
        job.scores = [];
        const { rig } = this.lab.hall, { fast, plain, nets } = this.files, b = new Bench(rig, await engine(fast, plain, nets, set.bits), { kind: skill, net: stage, balls, from: 50000, set });
        while (!b.pump(7)) { note(0, b.score); await new Promise((r) => setTimeout(r, 9)); if (job.stop) throw new Error('stopped'); }
        note(0, b.score);
      });
      if (!job.stop) this.report(skill, stage, set, sum(), (performance.now() - begun) / 1000);
    } catch (e) { if (!job.stop) { console.error(e); this.results.prepend(el('tr', {}, el('td', { colSpan: 3, textContent: 'The test broke off. Try again with fewer balls.' }))); } }
    job.threads.forEach((t) => t.terminate());
    if (this.job === job) { this.job = null; this.start.textContent = 'Run the test'; this.bar.hidden = true; }
  }
  cancel() { const { job } = this; if (!job) return; job.stop = true; job.halt?.(); }
  report(skill, stage, set, s, seconds) {
    const [lo, hi] = between(s.on, s.balls), what = changed(set).map((k) => `${k.name.toLowerCase()} ${k.say(set[k.id])}`).join(', ') || 'as trained';
    const row = el('tr', {}, el('td', {}, el('b', { textContent: `${NAME[skill]}, ${this.lab.age(stage)}` }), el('span', { textContent: what })), el('td', {}, el('b', { textContent: percent(s.on / s.balls) }), el('span', { textContent: `${percent(lo)} to ${percent(hi)}` })), el('td', {}, el('b', { textContent: s.falls }), el('span', { textContent: `in ${s.balls.toLocaleString('en')}, ${seconds.toFixed(0)} s` })));
    row.title = 'Set the knobs like this again'; row.onclick = () => this.all({ ...set });
    this.results.prepend(row);
    while (this.results.children.length > 8) this.results.lastChild.remove();
  }
}
export { apply };

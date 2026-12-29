// Every sound is synthesised. The music runs on match time: it only exists while the ball is in the air,
// each touch plays the next note of the phrase, each trip over the net moves to the next chord, and long
// rallies grow the arrangement. Slow motion slows it down and closes the filter.
import { BEAT } from '../match/court.js';

// The "royal road" progression in D: root, voicing, the three notes that pass, set and hit play.
const ROAD = [
  { root: 43, chord: [59, 62, 66, 69], sing: [71, 74, 78] },
  { root: 45, chord: [57, 61, 64, 67], sing: [73, 76, 81] },
  { root: 42, chord: [57, 61, 64, 66], sing: [73, 76, 78] },
  { root: 47, chord: [59, 62, 66, 69], sing: [74, 78, 83] },
];
const hz = (m) => 440 * 2 ** ((m - 69) / 12);
const STEP = BEAT / 4;

export class Sound {
  constructor() {
    this.ctx = null;
    this.level = 0.9;
    this.on = true;
    this.step = null;
    this.place = 0; // chord
    this.layer = 0;
    this.nextChirr = 0;
  }
  /** Browsers only allow sound after a click. */
  wake() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return;
    const c = (this.ctx = new C({ latencyHint: 'interactive' })), g = (v, to) => { const n = c.createGain(); n.gain.value = v; if (to) n.connect(to); return n; };
    const squash = c.createDynamicsCompressor();
    Object.entries({ threshold: -14, knee: 18, ratio: 4, attack: 0.004, release: 0.18 }).forEach(([k, v]) => (squash[k].value = v));
    this.out = g(this.on ? this.level : 0);
    squash.connect(this.out).connect(c.destination);
    // The hall: two seconds of wooden echo.
    const n = Math.floor(c.sampleRate * 2.1), ir = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); let y = 0; for (let i = 0; i < n; i++) { const u = i / n, k = 0.55 - 0.45 * u; y += (Math.random() * 2 - 1 - y) * k; d[i] = y * Math.exp(-u * 6.2) * (i < c.sampleRate * 0.012 ? 0.3 : 1); } }
    this.hall = c.createConvolver();
    this.hall.buffer = ir;
    this.hall.connect(g(0.55, squash));
    this.fx = g(1, squash); this.fxHall = g(0.32, this.hall); this.fx.connect(this.fxHall);
    this.tone = c.createBiquadFilter();
    this.tone.type = 'lowpass'; this.tone.frequency.value = 15000; this.tone.Q.value = 0.4;
    this.music = g(0.62, this.tone);
    this.tone.connect(squash);
    this.tone.connect(g(0.26, this.hall));
    this.band = g(1, this.music); // cut when the ball drops
    const noise = (this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate)), d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // Air of the building.
    const air = c.createBufferSource(), low = c.createBiquadFilter();
    air.buffer = noise; air.loop = true; low.type = 'lowpass'; low.frequency.value = 220;
    air.connect(low).connect(g(0.02, squash)); air.start();
  }
  mute(off) { this.on = !off; if (this.ctx) this.out.gain.setTargetAtTime(this.on ? this.level : 0, this.ctx.currentTime, 0.03); }
  hush(v) { if (this.ctx) this.music.gain.setTargetAtTime(0.62 * v, this.ctx.currentTime, 0.12); }

  // -------------------------------------------------------------- building blocks
  pan(x, to) { const p = this.ctx.createStereoPanner?.(); if (!p) return to; p.pan.value = Math.max(-0.8, Math.min(0.8, x)); p.connect(to); return p; }
  tone_(t, { f, to = f, slide = 0.05, dur = 0.2, gain = 0.2, type = 'sine', attack = 0.002, out = this.fx, detune = 0 }) {
    const c = this.ctx, o = c.createOscillator(), a = c.createGain();
    o.type = type; o.detune.value = detune;
    o.frequency.setValueAtTime(f, t);
    if (to !== f) o.frequency.exponentialRampToValueAtTime(to, t + slide);
    a.gain.setValueAtTime(0.0001, t); a.gain.exponentialRampToValueAtTime(gain, t + attack); a.gain.exponentialRampToValueAtTime(0.0001, t + attack + dur);
    o.connect(a).connect(out);
    o.start(t); o.stop(t + attack + dur + 0.03);
  }
  hiss(t, { f = 2000, q = 0.8, type = 'bandpass', dur = 0.05, gain = 0.2, attack = 0.001, out = this.fx, to = f }) {
    const c = this.ctx, s = c.createBufferSource(), b = c.createBiquadFilter(), a = c.createGain();
    s.buffer = this.noise; b.type = type; b.frequency.setValueAtTime(f, t); b.Q.value = q;
    if (to !== f) b.frequency.exponentialRampToValueAtTime(to, t + dur);
    a.gain.setValueAtTime(0.0001, t); a.gain.exponentialRampToValueAtTime(gain, t + attack); a.gain.exponentialRampToValueAtTime(0.0001, t + attack + dur);
    s.connect(b).connect(a).connect(out);
    s.start(t, Math.random() * 1.5); s.stop(t + attack + dur + 0.03);
  }
  keys(t, m, { gain = 0.16, dur = 0.9, out = this.band, bright = 1 } = {}) { // electric piano: one operator bending another
    const c = this.ctx, f = hz(m), a = c.createOscillator(), b = c.createOscillator(), d = c.createGain(), g = c.createGain();
    a.frequency.value = f; b.frequency.value = f * 2.001;
    d.gain.setValueAtTime(f * 1.5 * bright, t); d.gain.exponentialRampToValueAtTime(f * 0.05, t + 0.35);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    b.connect(d).connect(a.frequency); a.connect(g).connect(out);
    a.start(t); b.start(t); a.stop(t + dur + 0.05); b.stop(t + dur + 0.05);
  }
  pad(t, notes, dur, gain = 0.03, cut = 900) {
    const c = this.ctx, f = c.createBiquadFilter(), g = c.createGain();
    f.type = 'lowpass'; f.frequency.setValueAtTime(cut * 0.5, t); f.frequency.linearRampToValueAtTime(cut, t + dur * 0.5);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(gain, t + Math.min(0.35, dur * 0.3)); g.gain.setTargetAtTime(0.0001, t + dur, 0.25);
    f.connect(g).connect(this.band);
    for (const m of notes) for (const e of [-7, 6]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = hz(m); o.detune.value = e; o.connect(f); o.start(t); o.stop(t + dur + 1.4); }
  }
  kick(t, g = 0.5) { this.tone_(t, { f: 128, to: 44, slide: 0.09, dur: 0.24, gain: g, out: this.band }); this.hiss(t, { f: 3200, dur: 0.012, gain: g * 0.22, out: this.band }); }
  hat(t, g = 0.05, open = false) { this.hiss(t, { f: 8800, type: 'highpass', dur: open ? 0.16 : 0.035, gain: g, out: this.band }); }
  clap(t, g = 0.16) { for (const d of [0, 0.011, 0.023]) this.hiss(t + d, { f: 1500, q: 1.1, dur: d ? 0.13 : 0.02, gain: g, out: this.band }); }

  // -------------------------------------------------------------- the gym
  /** Hands on leather. */
  hit(kind, power, x = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, out = this.pan(x, this.fx), p = Math.max(0.15, Math.min(1, power));
    if (kind === 'spike' || kind === 'serve') {
      this.tone_(t, { f: 250, to: 74, slide: 0.07, dur: 0.17, gain: 0.55 * p, out });
      this.hiss(t, { f: 1900, q: 0.6, dur: 0.045, gain: 0.7 * p, out });
      this.hiss(t, { f: 5200, q: 0.5, dur: 0.014, gain: 0.45 * p, out });
      if (kind === 'spike') this.tone_(t, { f: 90, to: 38, slide: 0.16, dur: 0.34, gain: 0.5 * p, out });
    } else if (kind === 'block') { this.tone_(t, { f: 190, to: 66, slide: 0.08, dur: 0.22, gain: 0.55 * p, out }); this.hiss(t, { f: 1300, q: 0.7, dur: 0.06, gain: 0.6 * p, out }); }
    else if (kind === 'set') { this.tone_(t, { f: 420, to: 300, slide: 0.04, dur: 0.07, gain: 0.15, out }); this.hiss(t, { f: 2600, q: 0.9, dur: 0.022, gain: 0.14, out }); }
    else { this.tone_(t, { f: 280, to: 150, slide: 0.05, dur: 0.11, gain: 0.32 * p + 0.08, out }); this.hiss(t, { f: 1500, q: 0.8, dur: 0.03, gain: 0.3 * p + 0.06, out }); }
  }
  floor(speed, x = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, out = this.pan(x, this.fx), p = Math.min(1, speed / 11);
    this.tone_(t, { f: 175, to: 62, slide: 0.06, dur: 0.2, gain: 0.12 + 0.62 * p, out });
    this.tone_(t, { f: 415, to: 380, dur: 0.05, gain: 0.05 + 0.16 * p, out });
    this.hiss(t, { f: 950, q: 0.6, dur: 0.04, gain: 0.08 + 0.4 * p, out });
  }
  net(speed, x = 0) { if (this.ctx) { const t = this.ctx.currentTime; this.hiss(t, { f: 3400, to: 900, q: 0.9, dur: 0.2, gain: Math.min(0.2, 0.05 + speed * 0.02), out: this.pan(x, this.fx), attack: 0.01 }); } }
  squeak(x, p = 1) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, f = 1250 + Math.random() * 900, out = this.pan(x, this.fx);
    this.tone_(t, { f, to: f * (1.15 + Math.random() * 0.25), slide: 0.07, dur: 0.05 + Math.random() * 0.05, gain: 0.016 * p, type: 'sawtooth', attack: 0.008, out });
  }
  step_(x, p = 1) { if (this.ctx) this.tone_(this.ctx.currentTime, { f: 105, to: 58, slide: 0.03, dur: 0.06, gain: 0.05 * p, out: this.pan(x, this.fx) }); }
  whistle(long = false) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, c = this.ctx, dur = long ? 0.85 : 0.34;
    for (const [f, g] of [[2790, 0.05], [3130, 0.034]]) {
      const o = c.createOscillator(), a = c.createGain(), l = c.createOscillator(), d = c.createGain();
      o.frequency.value = f; l.frequency.value = 34; d.gain.value = 55; l.connect(d).connect(o.frequency);
      a.gain.setValueAtTime(0.0001, t); a.gain.exponentialRampToValueAtTime(g, t + 0.02); a.gain.setValueAtTime(g, t + dur); a.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.06);
      o.connect(a).connect(this.fx); o.start(t); l.start(t); o.stop(t + dur + 0.1); l.stop(t + dur + 0.1);
    }
  }
  /** Robots have feelings, and small speakers. */
  voice(x, happy, seed = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + Math.random() * 0.12, out = this.pan(x, this.fx), b = 620 * (1 + 0.12 * (seed % 5));
    (happy ? [1, 1.26, 1.5] : [1, 0.84]).forEach((k, i) => this.tone_(t + i * 0.085, { f: b * k * 0.96, to: b * k, slide: 0.04, dur: happy ? 0.07 : 0.16, gain: 0.02, type: 'triangle', attack: 0.006, out }));
  }
  lamp() { if (this.ctx) { const t = this.ctx.currentTime; this.tone_(t, { f: 90, to: 60, dur: 0.12, gain: 0.3 }); this.hiss(t, { f: 2400, dur: 0.02, gain: 0.22 }); this.tone_(t + 0.05, { f: 100, dur: 0.9, gain: 0.012, type: 'sawtooth' }); } }
  click(up = true) { if (this.ctx) this.tone_(this.ctx.currentTime, { f: up ? 880 : 620, to: up ? 1180 : 520, slide: 0.03, dur: 0.05, gain: 0.05, type: 'triangle' }); }
  grade(g) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    if (g === 'perfect') for (const [i, m] of [86, 93, 98].entries()) this.keys(t + i * 0.03, m, { gain: 0.05, dur: 0.6, out: this.fx, bright: 1.6 });
    else if (g === 'great') this.keys(t, 86, { gain: 0.035, dur: 0.4, out: this.fx });
  }
  /** Evening cicadas: a falling, slowing kana-kana-kana. */
  cicadas(evening, quiet) {
    if (!this.ctx || !quiet || this.ctx.currentTime < this.nextChirr) return;
    const c = this.ctx, t0 = c.currentTime + 0.05, o = c.createOscillator(), a = c.createGain(), b = c.createBiquadFilter(), f = 4100 + Math.random() * 500;
    this.nextChirr = t0 + 2.2 + Math.random() * 4.5;
    o.type = 'sawtooth'; o.frequency.setValueAtTime(f, t0); o.frequency.linearRampToValueAtTime(f * 0.93, t0 + 4);
    b.type = 'bandpass'; b.frequency.value = f; b.Q.value = 14;
    a.gain.setValueAtTime(0.0001, t0);
    let t = t0, gap = 0.075;
    const loud = 0.010 + 0.014 * Math.min(1, evening);
    for (let i = 0; i < 26; i++) { const g = loud * Math.sin(Math.PI * Math.min(1, (i + 1) / 27)) ** 0.7; a.gain.linearRampToValueAtTime(g, t + gap * 0.25); a.gain.linearRampToValueAtTime(g * 0.12, t + gap * 0.9); t += gap; gap *= 1.035; }
    a.gain.linearRampToValueAtTime(0.0001, t + 0.1);
    o.connect(b).connect(a).connect(this.pan(Math.random() * 1.4 - 0.7, this.fxHall ? this.hall : this.fx));
    o.start(t0); o.stop(t + 0.2);
  }

  // -------------------------------------------------------------- the band
  start(place = 0) { this.place = place; this.layer = 0; this.step = null; if (this.ctx) { this.band.gain.cancelScheduledValues(this.ctx.currentTime); this.band.gain.setTargetAtTime(1, this.ctx.currentTime, 0.02); } }
  stop() { this.step = null; this.layer = 0; this.fresh = true; if (this.ctx) this.band.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.05); }
  /** The ball crossed the net: next chord, thicker arrangement. */
  turn(rally) { this.place = (this.place + 1) % ROAD.length; this.layer = rally; this.fresh = true; }
  /** A touch plays the next note of the phrase. */
  sing(kind, power) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, r = ROAD[this.place], i = kind === 'pass' || kind === 'dive' || kind === 'over' ? 0 : kind === 'set' ? 1 : 2, m = r.sing[i];
    this.keys(t, m, { gain: 0.15 + 0.07 * power, dur: 1.3 });
    this.keys(t, m - 12, { gain: 0.07, dur: 1.0 });
    if (i === 2) { for (const n of r.chord) this.keys(t, n + 12, { gain: 0.05, dur: 0.9 }); this.tone_(t, { f: hz(r.root - 12), dur: 0.7, gain: 0.3, out: this.band }); this.hiss(t, { f: 6500, type: 'highpass', dur: 0.8, gain: 0.05, out: this.band }); }
  }
  /** Schedule everything that falls into the next few hundredths of a second. */
  tick(now, beat0, speed, playing) {
    const c = this.ctx;
    if (!c) return;
    this.tone.frequency.setTargetAtTime(speed > 0.9 ? 15000 : 500 + 5200 * speed, c.currentTime, 0.05);
    if (!playing || speed < 0.02) { this.step = null; return; }
    const ahead = 0.07 * speed, first = Math.ceil((now - beat0) / STEP - 1e-6);
    if (this.step === null || this.step < first - 8) this.step = first;
    while (beat0 + this.step * STEP < now + ahead) {
      const t = c.currentTime + Math.max(0, (beat0 + this.step * STEP - now) / speed);
      this.play(this.step, t, STEP / speed);
      this.step++;
    }
  }
  play(s, t, len) {
    const r = ROAD[this.place], l = this.layer, q = ((s % 16) + 16) % 16;
    if (s < 12 && !l) { if (q % 4 === 0) { this.hiss(t, { f: 2600, q: 2, dur: 0.03, gain: 0.16, out: this.band }); this.tone_(t, { f: 980, dur: 0.03, gain: 0.05, out: this.band }); } return; } // count-in
    if (q % 8 === 0 || this.fresh) { this.pad(t, r.chord, len * 8, 0.016 + 0.004 * Math.min(l, 5), 700 + 260 * Math.min(l, 8)); this.fresh = false; }
    if (q % 2 === 0) { const a = [0, 2, 1, 3, 2, 1, 3, 2][q / 2]; this.keys(t, r.chord[a] + 12, { gain: 0.035 + 0.005 * Math.min(l, 4), dur: 0.32, bright: 0.6 }); }
    if (l >= 1 && q % 4 === 0) this.kick(t, 0.36 + 0.03 * Math.min(l, 6));
    if (l >= 2 && q % 4 === 2) this.hat(t, 0.045, l >= 5);
    if (l >= 3 && q % 2 === 0) this.tone_(t, { f: hz(r.root - (q % 8 === 6 ? 0 : 12)), dur: 0.13, gain: 0.2, type: 'triangle', out: this.band });
    if (l >= 4 && q % 8 === 4) this.clap(t, 0.12);
    if (l >= 5) this.hat(t, q % 2 ? 0.014 : 0.026);
    if (l >= 6 && (q === 0 || q === 6 || q === 10)) for (const n of r.chord) this.keys(t, n + 12, { gain: 0.028, dur: 0.25, bright: 1.5 });
  }
  /** The last chord rings on in the empty hall. */
  finale(won, over) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + 0.05, n = won ? [50, 62, 66, 69, 74, 78] : [47, 59, 62, 66, 69];
    n.forEach((m, i) => this.keys(t + i * (won ? 0.045 : 0.09), m, { gain: over ? 0.1 : 0.065, dur: over ? 3.4 : 1.9, out: this.fx, bright: won ? 1 : 0.5 }));
  }
}

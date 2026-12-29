// One match lasts as long as a sunset. `Evening` turns a single number (0 late afternoon, 0.85 the last
// light just above the net, 1 dusk with the lamps on) into the sun, the sky and the baked bounce light.
import * as T from 'three';
import gym from '../../gym/gym.json';

const KEYS = [
  { at: 0, fill: [0.86, 1.0, 1.22], el: 29, az: 24, sun: [1, 0.78, 0.5], power: 15, low: [0.98, 0.84, 0.66], high: [0.42, 0.62, 0.92], sky: 1.15, glow: [1, 0.86, 0.62], clouds: 0.8, stars: 0, exposure: 1 },
  { at: 0.4, fill: [0.86, 0.92, 1.18], el: 23, az: 27, sun: [1, 0.68, 0.36], power: 14.5, low: [1, 0.76, 0.5], high: [0.44, 0.56, 0.82], sky: 1.05, glow: [1, 0.76, 0.44], clouds: 0.85, stars: 0, exposure: 1.04 },
  { at: 0.7, fill: [0.74, 0.74, 1.12], el: 17.5, az: 31, sun: [1, 0.51, 0.2], power: 13.5, low: [1, 0.58, 0.33], high: [0.46, 0.46, 0.7], sky: 0.9, glow: [1, 0.55, 0.24], clouds: 0.95, stars: 0, exposure: 1.12 },
  { at: 0.85, fill: [0.6, 0.56, 1.02], el: 14.5, az: 33, sun: [1, 0.4, 0.13], power: 12.5, low: [1, 0.46, 0.25], high: [0.42, 0.34, 0.56], sky: 0.74, glow: [1, 0.4, 0.14], clouds: 1, stars: 0, exposure: 1.24 },
  { at: 0.93, fill: [0.4, 0.42, 0.86], el: 11.5, az: 34.5, sun: [1, 0.3, 0.1], power: 5, low: [0.82, 0.34, 0.28], high: [0.2, 0.2, 0.42], sky: 0.52, glow: [0.8, 0.26, 0.12], clouds: 1, stars: 0.2, exposure: 1.35 },
  { at: 1, fill: [0.2, 0.3, 0.7], el: 8, az: 36, sun: [1, 0.25, 0.1], power: 0, low: [0.42, 0.26, 0.34], high: [0.07, 0.11, 0.27], sky: 0.42, glow: [0.24, 0.1, 0.09], clouds: 0.8, stars: 1, exposure: 1.3 },
];
const LAMP = [1, 0.87, 0.67];
const mix = (a, b, u) => (Array.isArray(a) ? a.map((v, i) => v + (b[i] - v) * u) : a + (b - a) * u);

export class Evening {
  constructor() {
    this.value = -1;
    this.lamps = new Float32Array(10); // each lamp warms up on its own
    const v = () => ({ value: new T.Vector3() });
    this.uniforms = {
      uSun: v(), uSunColor: v(), uSkyLow: v(), uSkyHigh: v(), uGlow: v(), uLamp: v(), uAir: { value: new T.Vector4() },
      uBake: { value: [0, 1, 2, 3].map(() => new T.Vector3()) }, uLampOn: { value: this.lamps },
    };
    this.gain = { sun: 1.8, sky: 3.4, lamps: 1.0 }; // the eye adapts: bounced light is lifted against the direct one
    this.set(0);
  }
  /** Returns true when the light has changed enough to look at the room again. */
  set(value, time = 0) {
    const u = this.uniforms;
    u.uAir.value.x = time;
    const on = this.lamps.reduce((a, b) => a + b, 0) / this.lamps.length;
    if (Math.abs(value - this.value) < 1e-5 && on === this.on) return false;
    this.value = value;
    this.on = on;
    let i = 1;
    while (i < KEYS.length - 1 && KEYS[i].at < value) i++;
    const a = KEYS[i - 1], b = KEYS[i], k = Math.min(1, Math.max(0, (value - a.at) / (b.at - a.at)));
    const now = (this.now = Object.fromEntries(Object.keys(a).map((key) => [key, mix(a[key], b[key], k)])));
    const el = (now.el * Math.PI) / 180, az = (now.az * Math.PI) / 180;
    u.uSun.value.set(Math.cos(el) * Math.sin(az), Math.cos(el) * Math.cos(az), Math.sin(el));
    u.uSunColor.value.set(...now.sun).multiplyScalar(now.power);
    u.uSkyLow.value.set(...now.low).multiplyScalar(now.sky);
    u.uSkyHigh.value.set(...now.high).multiplyScalar(now.sky);
    u.uGlow.value.set(...now.glow).multiplyScalar(5.5);
    u.uLamp.value.set(...LAMP).multiplyScalar(on);
    u.uAir.value.y = now.clouds; u.uAir.value.z = now.stars;
    const [g, l] = [gym.suns.gold[0], gym.suns.low[0]], m = Math.min(1, Math.max(0, (g - now.el) / (g - l))), s = gym.light.scale;
    u.uBake.value[0].copy(u.uSunColor.value).multiplyScalar(s[0] * (1 - m) * this.gain.sun);
    u.uBake.value[1].copy(u.uSunColor.value).multiplyScalar(s[1] * m * this.gain.sun);
    u.uBake.value[2].set(...now.fill).multiplyScalar(s[2] * this.gain.sky);
    u.uBake.value[3].copy(u.uLamp.value).multiplyScalar(s[3] * 3.4 * this.gain.lamps);
    return true;
  }
  get exposure() { return this.now.exposure; }
}

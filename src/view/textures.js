// Everything that looks like a picture is painted at load time: noise, banners, the clock, the notice board.
import { random } from '../match/court.js';

/** 256 x 256 tile: two soft clouds (r, b), fine grain (g) and streaks (a). Mean 0.5. */
export function noiseTexture(gl, n = 256) {
  const rng = random(11), out = new Uint8Array(n * n * 4);
  const cloud = (cells, octaves, px = 1, py = 1) => {
    const acc = new Float32Array(n * n);
    let amp = 1;
    for (let o = 0; o < octaves; o++, amp *= 0.52) {
      const w = Math.min(n, cells * px << o), h = Math.min(n, cells * py << o), g = Float32Array.from({ length: w * h }, () => rng());
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        const u = (x / n) * w, v = (y / n) * h, i = u | 0, j = v | 0, s = (u - i) ** 2 * (3 - 2 * (u - i)), t = (v - j) ** 2 * (3 - 2 * (v - j));
        const a = g[j * w + i], b = g[j * w + (i + 1) % w], c = g[((j + 1) % h) * w + i], d = g[((j + 1) % h) * w + (i + 1) % w];
        acc[y * n + x] += amp * (a + (b - a) * s + (c - a) * t + (a - b - c + d) * s * t);
      }
    }
    let m = 0, q = 0;
    for (const v of acc) m += v;
    m /= acc.length;
    for (const v of acc) q += (v - m) ** 2;
    q = Math.sqrt(q / acc.length);
    return acc.map((v) => 0.5 + ((v - m) / q) * 0.17);
  };
  const layers = [cloud(4, 6), cloud(64, 2), cloud(5, 5), cloud(2, 5, 1, 16)];
  layers.forEach((l, k) => { for (let i = 0; i < n * n; i++) out[i * 4 + k] = Math.max(0, Math.min(255, l[i] * 255)); });
  return gl.texture({ w: n, h: n, format: 'rgba8', data: out, mips: true, wrap: true, aniso: 8 });
}

const paper = (c, x, y, w, h, tint, turn, fn) => {
  c.save();
  c.translate(x + w / 2, y + h / 2);
  c.rotate(turn);
  c.shadowColor = 'rgba(0,0,0,.45)'; c.shadowBlur = 5; c.shadowOffsetY = 3;
  c.fillStyle = tint;
  c.fillRect(-w / 2, -h / 2, w, h);
  c.shadowColor = 'transparent';
  c.translate(-w / 2, -h / 2);
  fn(w, h);
  c.fillStyle = '#c23a22';
  c.beginPath(); c.ellipse(w / 2, 5, 6, 3.2, 0, 0, 7); c.fill();
  c.restore();
};

/** Five rows: banner on the shady side, banner on the sunny side, motto over the stage, clock, notice board. */
export function signs(gl, display = '400 100px "Dela", "Arial Black", sans-serif', text = '700 20px "Sofia", "Arial Narrow", sans-serif') {
  const W = 2048, H = 256, cv = document.createElement('canvas'), c = cv.getContext('2d'), rng = random(5);
  cv.width = W; cv.height = H * 5;
  const row = (k, fn) => { c.save(); c.translate(0, H * (4 - k)); c.beginPath(); c.rect(0, 0, W, H); c.clip(); fn(); c.restore(); };
  const words = (s, size, y, color, spread = 0) => {
    c.font = display.replace(/\d+px/, `${size}px`);
    c.fillStyle = color; c.textAlign = 'center'; c.textBaseline = 'middle';
    if ('letterSpacing' in c) c.letterSpacing = `${spread}px`;
    c.fillText(s, W / 2 + spread / 2, y);
    if ('letterSpacing' in c) c.letterSpacing = '0px';
  };
  const cloth = (base, edge) => {
    c.fillStyle = base; c.fillRect(0, 0, W, H);
    c.strokeStyle = edge; c.lineWidth = 7; c.strokeRect(20, 20, W - 40, H - 40);
    for (let i = 0; i < 26; i++) { c.fillStyle = '#d9d2c0'; c.beginPath(); c.arc(40 + (i * (W - 80)) / 25, 11, 4.5, 0, 7); c.fill(); }
  };
  row(0, () => { cloth('#8f1d16', '#f0dfb8'); words('KEEP IT UP', 178, H / 2 + 10, '#f7ead0', 34); });
  row(1, () => { cloth('#123a63', '#e8dcbc'); words('NOTHING FALLS HERE', 132, H / 2 + 9, '#f3e9d2', 14); });
  row(2, () => {
    c.fillStyle = '#d8c7a0'; c.fillRect(0, 0, W, H);
    for (let i = 0; i < 260; i++) { c.fillStyle = `rgba(${rng() < 0.5 ? '90,60,25' : '255,240,205'},${rng() * 0.05})`; c.fillRect(0, rng() * H, W, rng() * 3); }
    c.strokeStyle = '#4a2b14'; c.lineWidth = 16; c.strokeRect(8, 8, W - 16, H - 16);
    words('LOOK UP', 176, H / 2 + 10, '#2a1a10', 92);
  });
  row(3, () => { // clock face, stretched to the row; the hands are drawn by the shader
    c.fillStyle = '#efe9da'; c.fillRect(0, 0, W, H);
    c.save(); c.scale(W / H, 1);
    const r = H / 2;
    c.translate(r, r);
    c.fillStyle = '#1a1c20'; c.fillRect(-r, -r, H, H);
    c.fillStyle = '#f2ecdd'; c.beginPath(); c.arc(0, 0, r * 0.93, 0, 7); c.fill();
    c.fillStyle = '#17181b';
    for (let i = 0; i < 60; i++) { c.save(); c.rotate((i * Math.PI) / 30); const big = i % 5 === 0; c.fillRect(big ? -3 : -1.1, -r * 0.88, big ? 6 : 2.2, big ? 15 : 7); c.restore(); }
    c.font = display.replace(/\d+px/, '30px'); c.textAlign = 'center'; c.textBaseline = 'middle';
    for (let i = 1; i <= 12; i++) { const a = (i * Math.PI) / 6; c.fillText(i, Math.sin(a) * r * 0.68, -Math.cos(a) * r * 0.68 + 2); }
    c.restore();
  });
  row(4, () => { // notice board: learning curves, a bracket, a rota
    c.fillStyle = '#6b7f4e'; c.fillRect(0, 0, W, H);
    for (let i = 0; i < 9000; i++) { c.fillStyle = `rgba(${rng() < 0.5 ? '40,60,25' : '170,190,130'},.16)`; c.fillRect(rng() * W, rng() * H, 3, 1.5); }
    c.strokeStyle = '#7a4a22'; c.lineWidth = 18; c.strokeRect(6, 6, W - 12, H - 12);
    const say = (s, x, y, size, color = '#22242a', align = 'left') => { c.font = text.replace(/\d+px/, `${size}px`); c.fillStyle = color; c.textAlign = align; c.textBaseline = 'alphabetic'; c.fillText(s, x, y); };
    paper(c, 70, 36, 420, 184, '#f6f1e3', -0.02, (w, h) => {
      say('REWARD', 24, 34, 24);
      c.strokeStyle = '#22242a'; c.lineWidth = 2; c.beginPath(); c.moveTo(24, 46); c.lineTo(24, h - 20); c.lineTo(w - 20, h - 20); c.stroke();
      c.strokeStyle = '#d2431f'; c.lineWidth = 4; c.beginPath();
      for (let i = 0; i <= 90; i++) { const u = i / 90, y = 1 / (1 + Math.exp(-(u - 0.42) * 11)) + (rng() - 0.5) * 0.09; c.lineTo(26 + u * (w - 50), h - 24 - y * (h - 84)); }
      c.stroke();
    });
    paper(c, 540, 30, 460, 196, '#fffaf0', 0.012, (w, h) => {
      say('SPRING CUP', w / 2, 34, 26, '#b3271a', 'center');
      c.strokeStyle = '#22242a'; c.lineWidth = 3;
      for (let i = 0; i < 8; i++) { const y = 58 + i * 17; c.beginPath(); c.moveTo(24, y); c.lineTo(130, y); c.lineTo(130, i % 2 ? y - 17 : y + 17); c.stroke(); }
      for (let i = 0; i < 4; i++) { const y = 66.5 + i * 34; c.beginPath(); c.moveTo(130, y); c.lineTo(236, y); c.lineTo(236, i % 2 ? y - 34 : y + 34); c.stroke(); }
      for (let i = 0; i < 2; i++) { const y = 83.5 + i * 68; c.beginPath(); c.moveTo(236, y); c.lineTo(342, y); c.lineTo(342, i % 2 ? y - 68 : y + 68); c.stroke(); }
      c.strokeStyle = '#d2431f'; c.lineWidth = 5; c.beginPath(); c.moveTo(342, 117.5); c.lineTo(w - 24, 117.5); c.stroke();
    });
    paper(c, 1060, 40, 300, 176, '#e9f0f4', -0.03, (w) => {
      say('ROTA', 20, 34, 26, '#174a7c');
      ['Mop  7', 'Net  1 & 3', 'Balls  10', 'Charging  everyone'].forEach((s, i) => say(s, 22, 68 + i * 28, 21));
    });
    paper(c, 1410, 30, 250, 200, '#ffe27a', 0.035, () => { say('NO', 24, 64, 44); say('DUNKING', 24, 108, 44); say('(sorry, 24)', 26, 148, 24); });
    paper(c, 1720, 46, 250, 164, '#f6f1e3', -0.015, (w, h) => {
      c.strokeStyle = '#174a7c'; c.lineWidth = 4;
      c.strokeRect(24, 26, w - 48, h - 52); c.beginPath(); c.moveTo(w / 2, 18); c.lineTo(w / 2, h - 18); c.stroke();
      c.fillStyle = '#d2431f';
      for (const [a, b] of [[0.2, 0.5], [0.3, 0.25], [0.42, 0.5], [0.3, 0.75]]) { c.beginPath(); c.arc(a * w, b * h, 7, 0, 7); c.fill(); }
      c.strokeStyle = '#d2431f'; c.setLineDash([8, 6]); c.beginPath(); c.moveTo(0.42 * w, 0.5 * h); c.quadraticCurveTo(0.6 * w, 0.0, 0.84 * w, 0.62 * h); c.stroke(); c.setLineDash([]);
    });
  });
  return gl.texture({ w: W, h: H * 5, format: 'srgb8', image: cv, mips: true, aniso: 8 });
}

/** Numerals 0..9 in one row. */
export function digits(gl, font = '400 200px "Dela", "Arial Black", sans-serif') {
  const c = document.createElement('canvas'), W = 256, H = 256;
  c.width = W * 10; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, c.width, H);
  g.fillStyle = '#fff'; g.font = font; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  for (let i = 0; i < 10; i++) {
    const m = g.measureText(i), h = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent, w = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
    g.save(); g.translate(W * (i + 0.5), H - 6); g.scale(Math.min((W * 0.76) / w, 1.25), (H - 12) / h); g.fillText(i, 0, -m.actualBoundingBoxDescent); g.restore();
  }
  return gl.texture({ w: W * 10, h: H, format: 'rgba8', image: c, mips: true, aniso: 8 });
}

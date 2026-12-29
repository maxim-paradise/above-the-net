// One verb and one direction, from any device: pointer or stick says where, any press says when.
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

export class Input {
  constructor(surface) {
    this.point = { x: 0, y: 0.1 }; // clip space
    this.stick = { x: 2.8, y: 0 }; // on the floor, when steered by keys or a pad
    this.device = matchMedia('(pointer: coarse)').matches ? 'touch' : 'mouse';
    this.keys = new Set();
    this.press = () => {};
    this.command = () => {};
    const place = (e) => { this.point.x = (e.clientX / innerWidth) * 2 - 1; this.point.y = 1 - (e.clientY / innerHeight) * 2; };
    surface.addEventListener('pointermove', (e) => { place(e); this.device = e.pointerType === 'mouse' ? 'mouse' : 'touch'; });
    surface.addEventListener('pointerdown', (e) => { place(e); this.device = e.pointerType === 'mouse' ? 'mouse' : 'touch'; e.preventDefault(); this.press(); });
    surface.addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('keydown', (e) => {
      const k = e.code;
      if (/^(Arrow|Key[WASD])/.test(k)) { this.keys.add(k); if (e.target === document.body || e.target === surface) { this.device = 'keys'; e.preventDefault(); } }
      if (e.repeat || (e.target instanceof HTMLElement && e.target.closest('button, input, [role=radio]') && (k === 'Space' || k === 'Enter'))) return;
      if (k === 'Space' || k === 'Enter' || k === 'KeyJ') { e.preventDefault(); this.press(); }
      if (k === 'Escape' || k === 'KeyP') this.command('pause');
      if (k === 'KeyM') this.command('mute');
      if (k === 'KeyF') this.command('full');
      if (k === 'KeyH') this.command('photo');
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => { this.keys.clear(); this.command('blur'); });
    this.pad = {};
  }
  poll(dt) {
    const down = (...k) => k.some((c) => this.keys.has(c));
    const v = 4.6 * dt, s = this.stick;
    s.x += v * (down('KeyW', 'ArrowUp') - down('KeyS', 'ArrowDown'));
    s.y += v * (down('KeyA', 'ArrowLeft') - down('KeyD', 'ArrowRight'));
    const pad = navigator.getGamepads?.()?.find?.((g) => g?.connected);
    if (pad) {
      const [ax = 0, ay = 0] = pad.axes, on = pad.buttons.slice(0, 4).some((b) => b.pressed) || pad.buttons[7]?.pressed, start = pad.buttons[9]?.pressed;
      if (Math.hypot(ax, ay) > 0.22) { this.device = 'pad'; const k = 1 - Math.exp(-dt * 14); s.x += (2.7 - ay * 1.8 - s.x) * k; s.y += (-ax * 2.5 - s.y) * k; }
      if (on && !this.pad.on) { this.device = 'pad'; this.press(); }
      if (start && !this.pad.start) this.command('pause');
      this.pad = { on, start };
    }
    s.x = clamp(s.x, 0.8, 4.4); s.y = clamp(s.y, -2.5, 2.5);
  }
  get direct() { return this.device === 'keys' || this.device === 'pad'; }
}

/**
 * Ultra-lightweight 20ms synthesized tactile Web Audio Foley.
 * Never competes with voiceover (gain <= 0.06); toggleable via setEnabled().
 */
class FoleyEngine {
  constructor() {
    this.enabled = true;
    this.ctx = null;
  }

  bindContext(ctx) {
    this.ctx = ctx;
  }

  setEnabled(v) {
    this.enabled = Boolean(v);
  }

  _ready() {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return false;
    return true;
  }

  // Mechanical knob detent click when crossing swipe threshold
  detent() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1180, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.018);
    gain.gain.setValueAtTime(0.055, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.02);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.022);
  }

  // Warm short harmonic fifth ping for LIKE / STAR
  like() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    [523.25, 783.99].forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.024);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.024);
      gain.gain.linearRampToValueAtTime(0.048, now + idx * 0.024 + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.024 + 0.09);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + idx * 0.024);
      osc.stop(now + idx * 0.024 + 0.095);
    });
  }

  // Subtle damped low-pass breath for SKIP / PASS
  skip() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.045);
    gain.gain.setValueAtTime(0.045, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.048);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.052);
  }

  // Soft upward rewind chirp for UNDO
  undo() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(290, now);
    osc.frequency.exponentialRampToValueAtTime(640, now + 0.055);
    gain.gain.setValueAtTime(0.04, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.064);
  }
}

export const foley = new FoleyEngine();

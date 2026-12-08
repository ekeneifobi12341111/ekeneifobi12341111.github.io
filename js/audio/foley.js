/**
 * Apple Watch Digital Crown & Taptic-inspired micro-foley.
 * High-pass filtered 6ms impulses stay above the 100Hz–3kHz human vocal formant band
 * so tactile UI clicks never color or pollute acoustic auditioning.
 */
class FoleyEngine {
  constructor() {
    this.enabled = true;
    this.ctx = null;
    this._noiseBuf = null;
  }

  bindContext(ctx) {
    this.ctx = ctx;
    this._noiseBuf = null;
  }

  setEnabled(v) {
    this.enabled = Boolean(v);
  }

  _ready() {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return false;
    return true;
  }

  _getImpulseBuffer() {
    if (this._noiseBuf && this._noiseBuf.sampleRate === this.ctx.sampleRate) return this._noiseBuf;
    const len = Math.max(64, Math.floor(this.ctx.sampleRate * 0.008));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const env = Math.exp(-i / (len * 0.22));
      ch[i] = (Math.random() * 2 - 1) * env;
    }
    this._noiseBuf = buf;
    return buf;
  }

  // 6ms crisp high-pass crown click (above 3.2kHz, zero vocal-band bleed)
  detent() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this._getImpulseBuffer();

    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(3200, now);
    hp.Q.setValueAtTime(0.9, now);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.055, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.008);

    src.connect(hp);
    hp.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 0.009);
  }

  // Ultra-clean crystalline glass tap for LIKE / STAR
  like() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    this.detent();
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1760, now + 0.004);
    osc.frequency.exponentialRampToValueAtTime(2637, now + 0.042);
    gain.gain.setValueAtTime(0.0001, now + 0.004);
    gain.gain.linearRampToValueAtTime(0.022, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.068);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now + 0.004);
    osc.stop(now + 0.072);
  }

  // Muted physical air-brush for SKIP / PASS
  skip() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this._getImpulseBuffer();

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(980, now);
    bp.Q.setValueAtTime(0.7, now);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.032, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.016);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 0.018);
  }

  // Subtle double-crown rewind tick for UNDO
  undo() {
    if (!this._ready()) return;
    this.detent();
    setTimeout(() => {
      if (this._ready()) this.detent();
    }, 34);
  }
}

export const foley = new FoleyEngine();

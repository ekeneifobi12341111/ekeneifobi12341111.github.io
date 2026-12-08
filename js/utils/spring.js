/**
 * Frame-rate independent sub-stepped damped harmonic oscillator (60Hz / 120Hz / 240Hz native)
 * + Rolling-window instantaneous pointer velocity tracker.
 */

export function stepSpring(cur, vel, target, dtSec, stiffness = 320, damping = 28) {
  // Sub-step at <= 4ms for unconditional numerical stability at any refresh rate
  const maxStep = 0.004;
  let rem = Math.min(0.05, Math.max(0, dtSec));
  let x = cur;
  let v = vel;
  while (rem > 0) {
    const h = rem > maxStep ? maxStep : rem;
    const force = (target - x) * stiffness;
    const accel = force - v * damping;
    v += accel * h;
    x += v * h;
    rem -= h;
  }
  return [x, v];
}

export function createVelocityTracker(windowMs = 75) {
  const samples = [];
  return {
    reset(x, y, t = performance.now()) {
      samples.length = 0;
      samples.push({ x, y, t });
    },
    add(x, y, t = performance.now()) {
      samples.push({ x, y, t });
      const cutoff = t - windowMs;
      while (samples.length > 2 && samples[0].t < cutoff) {
        samples.shift();
      }
    },
    /** Returns velocity in px/ms (matching gesture physics conventions) */
    get(now = performance.now()) {
      const cutoff = now - windowMs;
      while (samples.length > 2 && samples[0].t < cutoff) {
        samples.shift();
      }
      if (samples.length < 2) return { vx: 0, vy: 0 };
      const first = samples[0];
      const last = samples[samples.length - 1];
      const dt = Math.max(8, last.t - first.t);
      return {
        vx: (last.x - first.x) / dt,
        vy: (last.y - first.y) / dt
      };
    }
  };
}

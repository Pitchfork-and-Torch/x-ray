/**
 * Small signal helpers for the world lock. No DOM.
 *
 * OneEuro is an adaptive low-pass: heavy smoothing while the phone is still,
 * so cards do not shimmer, and light smoothing while it turns, so they do not lag.
 */

function alphaFor(dt, cutoff) {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
}

export class OneEuro {
  constructor({ minCutoff = 1.2, beta = 0.06, dCutoff = 1 } = {}) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.reset();
  }

  reset(value) {
    this.t = null;
    this.x = value == null ? 0 : value;
    this.dx = 0;
    this.primed = value != null;
  }

  /** `t` is seconds. Returns the filtered value. */
  filter(value, t) {
    if (!Number.isFinite(value)) return this.x;
    if (!this.primed || this.t == null) {
      this.x = value;
      this.dx = 0;
      this.t = t;
      this.primed = true;
      return value;
    }
    const dt = t - this.t;
    if (!(dt > 0)) return this.x;
    // A long gap means the tab slept. Start over instead of smearing across it.
    if (dt > 0.5) {
      this.x = value;
      this.dx = 0;
      this.t = t;
      return value;
    }
    const rate = (value - this.x) / dt;
    this.dx += alphaFor(dt, this.dCutoff) * (rate - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += alphaFor(dt, cutoff) * (value - this.x);
    this.t = t;
    return this.x;
  }
}

/**
 * Critically damped ease toward a target. Frame-rate independent.
 * Returns [value, velocity].
 */
export function smoothDamp(current, target, velocity, smoothTime, dt) {
  const time = Math.max(0.0001, smoothTime);
  const omega = 2 / time;
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = current - target;
  const temp = (velocity + omega * change) * dt;
  const nextVelocity = (velocity - omega * temp) * exp;
  let next = target + (change + temp) * exp;
  if ((target - current > 0) === (next > target)) {
    next = target;
    return [next, 0];
  }
  return [next, nextVelocity];
}

export function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function easeOutCubic(t) {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u * u;
}

export function smoothstep(lo, hi, v) {
  const t = clamp((v - lo) / (hi - lo || 1), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Running average for angles in degrees. Safe across the +/-180 wrap. */
export class CircularMean {
  constructor(rate = 0.02, warmup = 20) {
    this.rate = rate;
    this.warmup = warmup;
    this.reset();
  }

  reset() {
    this.s = 0;
    this.c = 0;
    this.n = 0;
  }

  add(deg) {
    if (!Number.isFinite(deg)) return;
    const r = (deg * Math.PI) / 180;
    const k = this.n === 0 ? 1 : Math.max(this.rate, 1 / (this.n + 1));
    this.s += (Math.sin(r) - this.s) * k;
    this.c += (Math.cos(r) - this.c) * k;
    this.n++;
  }

  /** Mean in degrees, or null until enough samples have arrived. */
  value() {
    if (this.n < this.warmup) return null;
    return (Math.atan2(this.s, this.c) * 180) / Math.PI;
  }
}

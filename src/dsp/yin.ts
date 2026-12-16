// YIN fundamental frequency estimator (de Cheveigné & Kawahara, 2002).
// Steps: difference function -> cumulative mean normalised difference (CMNDF)
// -> absolute threshold -> local minimum search -> parabolic interpolation.
// The CMNDF value at the chosen lag is the "aperiodicity" (0 = perfectly periodic).

export interface YinResult { f0: number; aperiodicity: number; }

export class Yin {
  readonly window: number; readonly tauMin: number; readonly tauMax: number;
  private d: Float64Array; private cm: Float64Array; private sq: Float64Array;

  constructor(readonly sampleRate: number, windowSamples: number, fmin: number, fmax: number, readonly threshold = 0.15) {
    this.window = windowSamples;
    this.tauMin = Math.max(2, Math.floor(sampleRate / fmax));
    this.tauMax = Math.min(Math.ceil(sampleRate / fmin), windowSamples);
    this.d = new Float64Array(this.tauMax + 2);
    this.cm = new Float64Array(this.tauMax + 2);
    this.sq = new Float64Array(windowSamples + this.tauMax + 2);
  }

  /** Number of samples needed from `offset` for one estimate. */
  get span(): number { return this.window + this.tauMax + 1; }

  /** Fills the CMNDF for the window at `offset`; false when there is not enough signal for an estimate. */
  private cmndf(x: ArrayLike<number>, offset: number): boolean {
    const W = this.window, T = this.tauMax, d = this.d, cm = this.cm, sq = this.sq;
    const n = W + T + 1;
    if (offset < 0 || offset + n > x.length) return false;
    // prefix sum of squares for the energy terms
    sq[0] = 0;
    for (let i = 0; i < n; i++) { const v = x[offset + i]; sq[i + 1] = sq[i] + v * v; }
    const e0 = sq[W];
    if (e0 < 1e-10) return false;
    // d(tau) = e(0) + e(tau) - 2 r(tau)
    for (let tau = 1; tau <= T; tau++) {
      let r = 0;
      for (let j = 0; j < W; j++) r += x[offset + j] * x[offset + j + tau];
      d[tau] = e0 + (sq[tau + W] - sq[tau]) - 2 * r;
    }
    cm[0] = 1; let run = 0;
    for (let tau = 1; tau <= T; tau++) { run += d[tau]; cm[tau] = run > 0 ? (d[tau] * tau) / run : 1; }
    return true;
  }

  /** Parabolic interpolation of the CMNDF minimum around an integer lag. */
  private refine(tau: number): number {
    const cm = this.cm;
    if (tau <= 1 || tau >= this.tauMax) return tau;
    const a = cm[tau - 1], b = cm[tau], c = cm[tau + 1];
    const den = a - 2 * b + c;
    if (den !== 0) { const delta = (0.5 * (a - c)) / den; if (Math.abs(delta) < 1) return tau + delta; }
    return tau;
  }

  estimate(x: ArrayLike<number>, offset = 0): YinResult {
    if (!this.cmndf(x, offset)) return { f0: NaN, aperiodicity: 1 };
    const T = this.tauMax, cm = this.cm;
    let tau = -1;
    for (let t = this.tauMin; t <= T; t++) {
      if (cm[t] < this.threshold) {
        while (t + 1 <= T && cm[t + 1] < cm[t]) t++;
        tau = t; break;
      }
    }
    if (tau < 0) { // no dip under threshold: take global minimum, flagged by its aperiodicity
      let best = this.tauMin;
      for (let t = this.tauMin + 1; t <= T; t++) if (cm[t] < cm[best]) best = t;
      tau = best;
    }
    const ap = cm[tau];
    if (tau >= T) return { f0: NaN, aperiodicity: Math.min(1, ap) };
    return { f0: this.sampleRate / this.refine(tau), aperiodicity: Math.min(1, Math.max(0, ap)) };
  }

  /**
   * Every dip (local minimum) of the CMNDF up to `maxAp`, in order of increasing period, keeping the `max` deepest.
   * Unlike `estimate`, which commits to the first dip under the threshold (prone to octave errors when a harmonic is
   * strong), this leaves the choice to a tracker that can weigh continuity across frames (see analyze.ts).
   */
  candidates(x: ArrayLike<number>, offset = 0, maxAp = 0.6, max = 6): YinResult[] {
    if (!this.cmndf(x, offset)) return [];
    const cm = this.cm; let out: { t: number; ap: number }[] = [];
    for (let t = Math.max(this.tauMin, 1); t < this.tauMax; t++) if (cm[t] <= maxAp && cm[t] < cm[t - 1] && cm[t] <= cm[t + 1]) out.push({ t, ap: cm[t] });
    if (out.length > max) {
      // keep the best few, and always classic YIN's own choice: the shortest period that fits under the threshold.
      // A clear high note fits every multiple of its period almost equally well, so the best few alone can miss it.
      const first = out.find(c => c.ap <= this.threshold);
      const top = [...out].sort((a, b) => a.ap - b.ap).slice(0, max);
      if (first && !top.includes(first)) top[max - 1] = first;
      out = top.sort((a, b) => a.t - b.t);
    }
    return out.map(c => ({ f0: this.sampleRate / this.refine(c.t), aperiodicity: Math.min(1, Math.max(0, c.ap)) }));
  }
}

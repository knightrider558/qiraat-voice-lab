import { Yin } from './yin';
import { describeHz } from './notes';
import { median, std } from './stats';

/** Streaming resampler: one-pole-pair low-pass then linear interpolation. Good enough for pitch work. */
export class StreamResampler {
  private pos = 0; private last = 0; private lp1 = 0; private lp2 = 0; private readonly a: number; private readonly ratio: number;
  constructor(readonly inRate: number, readonly outRate: number) {
    this.ratio = inRate / outRate;
    const fc = Math.min(0.45 * outRate, 7000); this.a = Math.exp((-2 * Math.PI * fc) / inRate);
  }
  process(input: Float32Array): Float32Array {
    if (this.ratio === 1) return input.slice();
    const out: number[] = []; const a = this.a;
    for (let i = 0; i < input.length; i++) {
      this.lp1 = (1 - a) * input[i] + a * this.lp1; this.lp2 = (1 - a) * this.lp1 + a * this.lp2;
      const cur = this.lp2;
      while (this.pos <= 1) { out.push(this.last + (cur - this.last) * this.pos); this.pos += this.ratio; }
      this.pos -= 1; this.last = cur;
    }
    return Float32Array.from(out);
  }
}

export interface LiveFrame { t: number; hz: number; conf: number; rmsDb: number; }

/** Ring-buffered YIN tracker producing one frame per 10 ms hop at 16 kHz. */
export class LivePitchTracker {
  private buf: Float32Array; private len = 0; private consumed = 0; private yin: Yin; readonly hop: number;
  private noise: number[] = []; noiseFloorDb = -70; levelDb = -20;
  constructor(readonly sr = 16000, fmin = 60, fmax = 900, readonly maxAp = 0.35) {
    this.yin = new Yin(sr, Math.round(0.032 * sr), fmin, fmax, 0.15); this.hop = Math.round(0.01 * sr);
    this.buf = new Float32Array(this.yin.span * 4);
  }
  push(x: Float32Array): LiveFrame[] {
    if (this.len + x.length > this.buf.length) { const nb = new Float32Array((this.len + x.length) * 2); nb.set(this.buf.subarray(0, this.len)); this.buf = nb; }
    this.buf.set(x, this.len); this.len += x.length;
    const out: LiveFrame[] = []; const span = this.yin.span;
    while (this.len >= span) {
      let acc = 0; for (let i = 0; i < span; i++) acc += this.buf[i] * this.buf[i];
      const db = 10 * Math.log10(acc / span + 1e-12);
      const t = (this.consumed + span / 2) / this.sr;
      // rolling level history (last 5 s): gate sits 8 dB over the floor but never above (speech level − 18 dB)
      this.noise.push(db); if (this.noise.length > 500) this.noise.shift();
      if (this.noise.length % 25 === 1) { const sorted = this.noise.slice().sort((a, b) => a - b); this.noiseFloorDb = sorted[Math.floor(sorted.length * 0.1)]; this.levelDb = sorted[Math.floor(sorted.length * 0.9)]; }
      const gate = Math.max(-58, Math.min(this.noiseFloorDb + 8, this.levelDb - 18));
      let hz = NaN, conf = 0;
      if (db > gate) { const r = this.yin.estimate(this.buf, 0); if (Number.isFinite(r.f0) && r.aperiodicity <= this.maxAp) { hz = r.f0; conf = 1 - r.aperiodicity; } }
      out.push({ t, hz, conf, rmsDb: db });
      this.buf.copyWithin(0, this.hop, this.len); this.len -= this.hop; this.consumed += this.hop;
    }
    return out;
  }
}

export interface RefTrack { hopSec: number; rel: Float32Array; hz: Float32Array; e: Float32Array; start: number; medianHz: number; }

export interface AlignedPoint { userT: number; refT: number; userHz: number; refHz: number; relCents: number; absCents: number; }

/**
 * Online DTW follower: each 20 ms user frame extends the cumulative-cost column
 * within a window around the current reference position. The reference position
 * is the window cell with the lowest accumulated cost.
 */
export class OnlineAligner {
  private Dprev: Float64Array; private Dcur: Float64Array; private pos = 0; private j = 0;
  private userVoiced: number[] = []; private eHist: number[] = []; userMedianHz = NaN;
  private acc: LiveFrame[] = []; private prevLo = 0; private prevHi = -1;
  constructor(readonly ref: RefTrack, readonly back = 25, readonly ahead = 50) {
    this.Dprev = new Float64Array(ref.rel.length).fill(Infinity); this.Dcur = new Float64Array(ref.rel.length).fill(Infinity);
  }
  get position(): number { return this.ref.start + this.pos * this.ref.hopSec; }

  /** Feed 10 ms frames; returns an aligned point each time a 20 ms feature frame completes. */
  push(frames: LiveFrame[]): AlignedPoint[] {
    const out: AlignedPoint[] = [];
    for (const f of frames) {
      this.acc.push(f); if (this.acc.length < 2) continue;
      const pair = this.acc; this.acc = [];
      const vs = pair.filter(p => Number.isFinite(p.hz)).map(p => p.hz);
      const hz = vs.length ? median(vs) : NaN; const db = (pair[0].rmsDb + pair[1].rmsDb) / 2;
      if (Number.isFinite(hz)) { this.userVoiced.push(hz); if (this.userVoiced.length % 10 === 0 || this.userVoiced.length < 60) this.userMedianHz = median(this.userVoiced.slice(-1500)); }
      this.eHist.push(db); if (this.eHist.length > 1500) this.eHist.shift();
      const em = this.eHist.reduce((a, b) => a + b, 0) / this.eHist.length; const es = std(this.eHist) || 6;
      const e = (db - em) / es;
      const rel = Number.isFinite(hz) && this.userVoiced.length >= 30 ? 12 * Math.log2(hz / this.userMedianHz) : NaN;
      const relKnown = this.userVoiced.length >= 30;
      this.step(rel, e, Number.isFinite(hz), relKnown);
      const refHz = this.ref.hz[this.pos];
      out.push({
        userT: pair[1].t, refT: this.position, userHz: hz, refHz,
        relCents: Number.isFinite(rel) && Number.isFinite(this.ref.rel[this.pos]) ? (rel - this.ref.rel[this.pos]) * 100 : NaN,
        absCents: Number.isFinite(hz) && Number.isFinite(refHz) ? 1200 * Math.log2(hz / refHz) : NaN,
      });
    }
    return out;
  }

  private step(rel: number, e: number, voiced: boolean, relKnown: boolean) {
    const R = this.ref, n = R.rel.length; const lo = Math.max(0, this.pos - this.back), hi = Math.min(n - 1, this.pos + this.ahead);
    const cost = (i: number) => {
      const rv = Number.isFinite(R.rel[i]); const de = Math.abs(R.e[i] - e) * 0.35;
      if (voiced && rv) return relKnown ? Math.min(Math.abs(rel - R.rel[i]), 6) / 3 + de : 0.2 + de;
      if (voiced !== rv) return 1.2 + de; return de;
    };
    const cur = this.Dcur; for (let i = this.prevLo; i <= this.prevHi; i++) if (i < lo || i > hi) cur[i] = Infinity;
    let best = lo, bestV = Infinity;
    for (let i = lo; i <= hi; i++) {
      let m: number;
      if (this.j === 0) m = i === 0 ? 0 : Infinity;
      else m = Math.min(this.Dprev[i] + 0.5, i > 0 ? this.Dprev[i - 1] : Infinity);
      if (i > lo) m = Math.min(m, cur[i - 1] + 0.5);
      if (this.j > 0 && i === lo && !Number.isFinite(m)) m = bestPrev(this.Dprev, lo, hi);
      cur[i] = m + cost(i);
      if (cur[i] < bestV) { bestV = cur[i]; best = i; }
    }
    // swap columns
    const tmp = this.Dprev; this.Dprev = cur; this.Dcur = tmp; this.Dcur.fill(Infinity, lo, hi + 1);
    this.prevLo = lo; this.prevHi = hi; this.pos = best; this.j++;
  }
}

function bestPrev(D: Float64Array, lo: number, hi: number) { let b = Infinity; for (let i = lo; i <= hi; i++) b = Math.min(b, D[i]); return b; }

export type FeedbackKind = 'higher' | 'lower' | 'steady' | 'fluctuating' | 'abrupt' | 'short' | 'noisy';
export interface Feedback { kind: FeedbackKind; text: string; tone: 'good' | 'warn' | 'info'; at: number; }

/** Rate-limited coaching messages computed from the last second of aligned points. */
export class LiveFeedback {
  private hist: AlignedPoint[] = []; private frames: LiveFrame[] = []; private lastAt = -10; private lastKind: FeedbackKind | null = null;
  constructor(readonly ref: RefTrack, readonly minGapSec = 3, readonly thresholdCents = 100) {}
  pushFrames(f: LiveFrame[]) { this.frames.push(...f); if (this.frames.length > 300) this.frames.splice(0, this.frames.length - 300); }
  push(points: AlignedPoint[]): Feedback | null {
    this.hist.push(...points); if (this.hist.length > 100) this.hist.splice(0, this.hist.length - 100);
    if (!points.length) return null; const now = points[points.length - 1].userT;
    if (now - this.lastAt < this.minGapSec) return null;
    const fb = this.evaluate(now); if (!fb) return null;
    if (fb.kind === this.lastKind && now - this.lastAt < this.minGapSec * 2.5) return null;
    this.lastAt = now; this.lastKind = fb.kind; return fb;
  }
  private evaluate(now: number): Feedback | null {
    const recent = this.hist.filter(p => p.userT > now - 0.8);
    const fr = this.frames.filter(f => f.t > now - 2);
    const loud = fr.filter(f => f.rmsDb > -50);
    if (loud.length > 120 && loud.filter(f => Number.isFinite(f.hz)).length / loud.length < 0.2)
      return { kind: 'noisy', text: 'The input is too noisy or unpitched for reliable pitch detection.', tone: 'warn', at: now };
    const rel = recent.map(p => p.relCents).filter(Number.isFinite);
    if (rel.length >= 25) {
      const hi = rel.filter(c => c > this.thresholdCents).length / rel.length, lo = rel.filter(c => c < -this.thresholdCents).length / rel.length;
      if (hi > 0.7) return { kind: 'higher', text: 'Your pitch is higher than the reference contour here.', tone: 'warn', at: now };
      if (lo > 0.7) return { kind: 'lower', text: 'Your pitch is lower than the reference contour here.', tone: 'warn', at: now };
      // sustained check: reference flat over the window?
      const refHz = recent.map(p => p.refHz).filter(Number.isFinite); const usHz = recent.map(p => p.userHz).filter(Number.isFinite);
      if (refHz.length >= 25 && usHz.length >= 25) {
        const c = (v: number[]) => std(v.map(h => 1200 * Math.log2(h / v[0]))) || 0;
        const rs = c(refHz), us = c(usHz);
        if (rs < 25 && us > 45) return { kind: 'fluctuating', text: 'Your pitch is fluctuating during this sustained vowel.', tone: 'warn', at: now };
        if (rs < 25 && us < 20) return { kind: 'steady', text: 'You are maintaining the note consistently.', tone: 'good', at: now };
        // transition check
        const rj = 12 * Math.log2(refHz[refHz.length - 1] / refHz[0]), uj = 12 * Math.log2(usHz[usHz.length - 1] / usHz[0]);
        if (Math.abs(rj) > 2 && Math.abs(uj) > 2 && maxStep(usHz) > 2.5 * Math.max(0.4, maxStep(refHz))) return { kind: 'abrupt', text: 'Your pitch transition is less gradual than the reference.', tone: 'info', at: now };
      }
    }
    // stopped while the reference phrase continues
    const last = this.hist[this.hist.length - 1];
    const silentFor = (() => { let s = 0; for (let k = this.frames.length - 1; k >= 0 && !Number.isFinite(this.frames[k].hz) && this.frames[k].rmsDb < -50; k--) s += 0.01; return s; })();
    if (last && silentFor > 0.35 && silentFor < 0.6) {
      const i = Math.round((last.refT - this.ref.start) / this.ref.hopSec);
      let voicedAhead = 0; for (let k = i; k < Math.min(this.ref.hz.length, i + 25); k++) if (Number.isFinite(this.ref.hz[k])) voicedAhead++;
      if (voicedAhead > 18) return { kind: 'short', text: 'Your phrase is shorter than the reference. The reciter is still holding here.', tone: 'info', at: now };
    }
    return null;
  }
}
function maxStep(hz: number[]) { let m = 0; for (let i = 1; i < hz.length; i++) m = Math.max(m, Math.abs(12 * Math.log2(hz[i] / hz[i - 1]))); return m; }

export function noteLabel(hz: number, a4 = 440) { if (!Number.isFinite(hz)) return null; return describeHz(hz, a4); }

import type { Analysis } from './types';
/** Builds the 20 ms reference track used by the online aligner for a section of a reference analysis. */
export function buildRefTrack(a: Analysis, start: number, end: number): RefTrack {
  const hop = a.frames.hopSec, step = 0.02, per = Math.round(step / hop);
  const s = Math.max(0, Math.floor(start / hop)), e = Math.min(a.frames.f0.length, Math.ceil(end / hop));
  const v: number[] = []; for (let i = s; i < e; i++) if (Number.isFinite(a.frames.f0[i])) v.push(a.frames.f0[i]);
  const med = v.length ? median(v) : 150;
  const n = Math.max(1, Math.ceil((e - s) / per));
  const rel = new Float32Array(n).fill(NaN), hz = new Float32Array(n).fill(NaN), en = new Float32Array(n);
  const db: number[] = []; for (let i = s; i < e; i++) db.push(a.frames.rmsDb[i]);
  const dm = db.reduce((x, y) => x + y, 0) / Math.max(1, db.length), ds = std(db) || 6;
  for (let k = 0; k < n; k++) {
    const vv: number[] = []; let d = 0, c = 0;
    for (let i = s + k * per; i < Math.min(e, s + (k + 1) * per); i++) { if (Number.isFinite(a.frames.f0[i])) vv.push(a.frames.f0[i]); d += a.frames.rmsDb[i]; c++; }
    if (vv.length) { hz[k] = median(vv); rel[k] = 12 * Math.log2(hz[k] / med); }
    en[k] = c ? (d / c - dm) / ds : 0;
  }
  return { hopSec: step, rel, hz, e: en, start: s * hop, medianHz: med };
}

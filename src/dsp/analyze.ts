import { FFT, hann } from './fft';
import { Yin, YinResult } from './yin';
import {
  Analysis, AnalysisConfig, ANALYSIS_VERSION, ControlStats, FrameData, Pause, Phrase, PitchStats,
  QualityReport, SourceInfo, Spectrogram, TimbreStats, Confidence, Peaks,
} from './types';
import { analyseSustained, buildTransitions, pitchClass24, voicedRuns } from './notes';
import { finiteValues, hzToMidi, linToDb, mean, median, medianFilter, percentile, std } from './stats';

export type Progress = (stage: string, fraction: number) => void;

// ---------------------------------------------------------------- energy
export function rmsContour(x: Float32Array, sr: number, hopSec: number, winSec = 0.025): Float32Array {
  const hop = Math.round(hopSec * sr), win = Math.round(winSec * sr);
  const n = Math.max(1, Math.ceil(x.length / hop));
  const out = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    const c = f * hop, s = Math.max(0, c - (win >> 1)), e = Math.min(x.length, s + win);
    let acc = 0; for (let i = s; i < e; i++) acc += x[i] * x[i];
    out[f] = linToDb(Math.sqrt(acc / Math.max(1, e - s)));
  }
  return out;
}

export interface VadResult { active: Uint8Array; noiseFloorDb: number; speechLevelDb: number; thresholdDb: number; }

/** Adaptive energy-based voice activity detection with hysteresis and hangover. */
export function detectActivity(rmsDb: Float32Array, hopSec: number): VadResult {
  const vals = Array.from(rmsDb).filter(v => v > -119);
  const floor = vals.length ? percentile(vals, 10) : -120;
  const level = vals.length ? percentile(vals, 90) : -120;
  // cap at level−18 dB so continuous voice with no silent frames is not rejected
  const thr = Math.max(-62, Math.min(floor + Math.max(6, 0.3 * (level - floor)), level - 18));
  const on = thr, off = thr - 3; const hang = Math.round(0.06 / hopSec);
  const active = new Uint8Array(rmsDb.length); let state = false, quiet = 0;
  for (let i = 0; i < rmsDb.length; i++) {
    if (state) { if (rmsDb[i] < off) { quiet++; if (quiet > hang) { state = false; quiet = 0; } } else quiet = 0; }
    else if (rmsDb[i] >= on) state = true;
    active[i] = state ? 1 : 0;
  }
  return { active, noiseFloorDb: floor, speechLevelDb: level, thresholdDb: thr };
}

// ---------------------------------------------------------------- pitch
/** `confirmed`: frames whose pitch the harmonics confirmed against the reading an octave or a twelfth below (see dropSubharmonics). */
export interface RawPitch { f0: Float32Array; ap: Float32Array; confirmed?: Uint8Array; }

const PARITY_N = 1024, PARITY_HANN = (() => { const w = new Float64Array(PARITY_N); for (let n = 0; n < PARITY_N; n++) w[n] = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / (PARITY_N - 1)); return w; })();
/** Energy of x at one frequency over a 64 ms Hann window centred at `c` (Goertzel). */
function toneEnergy(x: Float32Array, c: number, hz: number, sr: number): number {
  const k = 2 * Math.cos((2 * Math.PI * hz) / sr); let s1 = 0, s2 = 0; const o = c - PARITY_N / 2;
  for (let n = 0; n < PARITY_N; n++) { const i = o + n; const s0 = (i >= 0 && i < x.length ? x[i] * PARITY_HANN[n] : 0) + k * s1 - s2; s2 = s1; s1 = s0; }
  return s1 * s1 + s2 * s2 - k * s1 * s2;
}

/**
 * Octave check by harmonics. A light, high tone (a quick ornament sung towards head voice) has few harmonics, and on
 * such a tone YIN's reading at twice the period fits as well as the true one, so a high flick would be drawn an octave
 * (or a twelfth) low. When a frame has readings lo and hi ≈ k·lo (k = 2, 3, 4) that fit about equally well, the
 * multiples of lo that are not multiples of k are measured: a real lo has them (its 1st, 3rd, 5th… harmonics), a
 * sub-harmonic does not. If they are more than 24 dB below the others, lo is removed. Real low notes keep their odd
 * harmonics far above that, so they are left alone. Returns the remaining readings and the pitches that were removed.
 */
/** A lower reading can be a false "subharmonic" of a higher one at any whole ratio, not only 1/2, 1/3 or 1/4: a clear
 *  high note (few overtones) fits 1/5, 1/6 … 1/14 of its pitch just as well. 900 Hz over 60 Hz needs ratios up to 15.
 *  Returns the whole ratio m (2–16) when `d` semitones is within `tol` of m×, otherwise 0. */
export function wholeRatio(d: number, tol: number) { const m = Math.round(2 ** (d / 12)); return m >= 2 && m <= 16 && Math.abs(d - 12 * Math.log2(m)) < tol ? m : 0; }

export function dropSubharmonics(x: Float32Array, c: number, cands: YinResult[], sr: number, maxAp: number): { cands: YinResult[]; removed: number[] } {
  if (cands.length < 2) return { cands, removed: [] };
  const gone = new Set<YinResult>(), energy = new Map<number, number>(); // energies by frequency, shared between pairs
  const tone = (hz: number) => { const key = Math.round(hz * 4); let e = energy.get(key); if (e === undefined) { e = toneEnergy(x, c, hz, sr); energy.set(key, e); } return e; };
  for (const hi of cands) {
    if (hi.aperiodicity > maxAp) continue;
    for (const lo of cands) {
      if (lo === hi || gone.has(lo) || lo.aperiodicity > hi.aperiodicity + 0.08) continue;
      const k = wholeRatio(12 * Math.log2(hi.f0 / lo.f0), 0.6); if (!k) continue;
      const base = hi.f0 / k; let inK = 0, outK = 0; // multiples of the lower reading, measured from the (more precise) higher one
      for (let m = 1; m <= 2 * k + 4 && m * base <= Math.min(2500, sr / 2 - 100); m++) { const e = tone(m * base); if (m % k === 0) inK += e; else outK += e; }
      if (inK > 0 && outK < inK * 10 ** -2.4) gone.add(lo);
    }
  }
  return gone.size ? { cands: cands.filter(q => !gone.has(q)), removed: [...gone].map(q => q.f0) } : { cands, removed: [] };
}

export function trackPitchRaw(x: Float32Array, cfg: AnalysisConfig, gate: Uint8Array | null, onProgress?: Progress): RawPitch {
  const sr = cfg.sampleRate, hop = Math.round((cfg.hopMs / 1000) * sr);
  const win = Math.round((cfg.pitchWindowMs / 1000) * sr);
  const yin = new Yin(sr, win, cfg.fminHz, cfg.fmaxHz, cfg.yinThreshold);
  const n = Math.max(1, Math.ceil(x.length / hop));
  const cands: YinResult[][] = new Array(n), removed: number[][] = new Array(n);
  const halfSpan = yin.span >> 1;
  for (let f = 0; f < n; f++) {
    cands[f] = []; removed[f] = [];
    if (gate && !gate[f]) continue;
    const off = f * hop - halfSpan;
    if (off < 0 || off + yin.span > x.length) continue;
    const r = dropSubharmonics(x, f * hop, yin.candidates(x, off).filter(c => c.f0 >= cfg.fminHz && c.f0 <= cfg.fmaxHz), sr, cfg.maxAperiodicity);
    cands[f] = r.cands; removed[f] = r.removed;
    if (onProgress && (f & 1023) === 0) onProgress('Pitch tracking (YIN)', f / n);
  }
  return decodePitch(cands, cfg.maxAperiodicity, removed);
}

// Tracker weights (costs are in "nats"; one frame = one hop).
const TRACK = {
  slope: 8,        // per unit of aperiodicity worse than the frame's best candidate
  subharmonic: 1,  // a candidate whose half/third period fits at least as well is probably a sub-octave
  sigma: 1.5,      // semitones per frame: pitch movement that costs 0.5 (an octave jump costs ≈32)
  maxGap: 15,      // frames: continuity is kept across short unvoiced gaps (consonants)
  confirmedJump: 4, // the most a leap to or from a reading the harmonics confirmed costs (see dropSubharmonics)
  skip: 1,         // leaving a voiced frame out of the contour costs this…
  skipSlope: 4,    // …plus up to this much more the more clearly periodic the frame is
  prior: 1,        // per frame, per 5 semitones beyond ±7 st from the voice's median register
  margin: 0.6,     // candidates more aperiodic than the best by more than this are ignored
};

/**
 * Chooses one pitch per frame among YIN's candidates with Viterbi decoding, so the contour stays
 * continuous and in the voice's register instead of jumping between the fundamental and a harmonic
 * (octave up) or a multiple of the period (octave down) whenever one dips slightly lower. A ragged frame
 * whose only candidates are off the line can be left out (unvoiced) rather than forcing a jump.
 * Two passes: the first finds the median register, the second adds the register prior.
 */
export function decodePitch(cands: YinResult[][], maxAp: number, removed?: number[][]): RawPitch {
  const n = cands.length;
  const f0 = new Float32Array(n).fill(NaN), ap = new Float32Array(n).fill(1), confirmed = new Uint8Array(n);
  const st = (hz: number) => 12 * Math.log2(hz / 100);
  // per frame: candidate pitches (st), aperiodicities and the prior-free emission cost
  const pitch: Float64Array[] = new Array(n), aps: Float64Array[] = new Array(n), emit: Float64Array[] = new Array(n), sure: Uint8Array[] = new Array(n);
  const voiced = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const c = cands[i]; if (!c.length) continue;
    let best = 0; for (let k = 1; k < c.length; k++) if (c[k].aperiodicity < c[best].aperiodicity) best = k;
    ap[i] = c[best].aperiodicity; f0[i] = c[best].f0;
    if (ap[i] > maxAp) continue;
    const keep = c.filter(v => v.aperiodicity <= ap[i] + TRACK.margin);
    voiced[i] = 1; pitch[i] = new Float64Array(keep.map(v => st(v.f0))); aps[i] = new Float64Array(keep.map(v => v.aperiodicity));
    // a reading whose own lower octave (or twelfth) the harmonics ruled out
    sure[i] = new Uint8Array(keep.map(v => (removed?.[i] ?? []).some(r => wholeRatio(st(v.f0) - st(r), 0.7) > 0) ? 1 : 0));
    emit[i] = new Float64Array(keep.map((v, k) => {
      let e = TRACK.slope * (v.aperiodicity - ap[i]);
      // a shorter period (2×, 3× or 4× the frequency) that fits at least as well means this one is a sub-octave
      if (keep.some(u => u !== v && u.aperiodicity <= v.aperiodicity + 0.02 && wholeRatio(st(u.f0) - pitch[i][k], 0.7) > 0)) e += TRACK.subharmonic;
      return e;
    }));
  }

  // cost of leaving a voiced frame out of the contour: cheap for ragged frames, dear for clearly periodic ones
  const V: number[] = []; for (let i = 0; i < n; i++) if (voiced[i]) V.push(i);
  const S = new Float64Array(V.length + 1); // prefix sums of skip costs over V
  for (let q = 0; q < V.length; q++) S[q + 1] = S[q] + TRACK.skip + TRACK.skipSlope * Math.max(0, maxAp - ap[V[q]]) / maxAp;

  /** Viterbi over the voiced frames; a path may skip frames (left unvoiced) and must stay continuous across short gaps. */
  const decode = (register: number | null): Int8Array => {
    const choice = new Int8Array(n).fill(-1);
    const cost: Float64Array[] = new Array(V.length), backR: Int32Array[] = new Array(V.length), backJ: Int8Array[] = new Array(V.length);
    const finish = (cs: number, e: number) => { // best end of the chain V[cs..e] (trailing frames may be skipped), then backtrack
      let bc = Infinity, r = -1, k = -1;
      for (let q = e; q >= cs && V[e] - V[q] <= TRACK.maxGap; q--) for (let j = 0; j < cost[q].length; j++) {
        const c = cost[q][j] + S[e + 1] - S[q + 1]; if (c < bc) { bc = c; r = q; k = j; }
      }
      while (r >= 0) { choice[V[r]] = k; const pr = backR[r][k], pk = backJ[r][k]; r = pr; k = pk; }
    };
    let cs = 0;
    for (let q = 0; q < V.length; q++) {
      const i = V[q];
      if (q > 0 && i - V[q - 1] > TRACK.maxGap) { finish(cs, q - 1); cs = q; }
      const P = pitch[i], m = P.length; cost[q] = new Float64Array(m); backR[q] = new Int32Array(m).fill(-1); backJ[q] = new Int8Array(m).fill(-1);
      for (let k = 0; k < m; k++) {
        let e = emit[i][k];
        if (register !== null) e += TRACK.prior * Math.max(0, Math.abs(P[k] - register) - 7) / 5;
        let best = S[q] - S[cs], br = -1, bj = -1; // start here, leaving the chain's earlier frames out
        for (let r = q - 1; r >= cs && i - V[r] <= TRACK.maxGap; r--) {
          // allowed movement grows slowly across a gap (a consonant rarely carries a big pitch leap)
          const varT = TRACK.sigma * TRACK.sigma * (1 + (i - V[r] - 1) / 4), skipped = S[q] - S[r + 1], Q = pitch[V[r]], C = cost[r];
          if (skipped >= best) break;
          for (let j = 0; j < Q.length; j++) {
            const d = P[k] - Q[j]; let jump = (d * d) / (2 * varT);
            // a leap up to (or back down from) a reading the harmonics confirmed is real: a quick high ornament
            if (jump > TRACK.confirmedJump && (d > 0 ? sure[i][k] : sure[V[r]][j])) jump = TRACK.confirmedJump;
            const c = C[j] + skipped + jump; if (c < best) { best = c; br = r; bj = j; }
          }
        }
        cost[q][k] = e + best; backR[q][k] = br; backJ[q][k] = bj;
      }
    }
    if (V.length) finish(cs, V.length - 1);
    return choice;
  };

  let choice = decode(null);
  const chosen: number[] = []; for (let i = 0; i < n; i++) if (choice[i] >= 0) chosen.push(pitch[i][choice[i]]);
  if (chosen.length) choice = decode(median(chosen));
  for (const i of V) {
    if (choice[i] >= 0) { f0[i] = 100 * Math.pow(2, pitch[i][choice[i]] / 12); ap[i] = aps[i][choice[i]]; confirmed[i] = sure[i][choice[i]]; }
    else { f0[i] = NaN; ap[i] = 1; } // left out by the tracker
  }
  return { f0, ap, confirmed };
}

/** At least half of frames s..e-1 are flagged. */
const mostly = (flag: Uint8Array | undefined, s: number, e: number) => { if (!flag) return false; let c = 0; for (let i = s; i < e; i++) c += flag[i]; return c * 2 >= e - s; };

/**
 * The tracker keeps long stretches continuous, but at the ragged edges of phrases a few frames can still land an octave
 * off (only the harmonic or a period multiple was periodic enough). Splits the contour into fragments at gaps and at
 * jumps over 6 semitones; a fragment shorter than 120 ms that is not within 7 semitones of either neighbouring fragment
 * (within 200 ms) is moved an octave if that puts it on the nearer neighbour, and dropped otherwise. A fragment above its
 * neighbour whose height the harmonics confirmed (a quick high ornament, see dropSubharmonics) is left as it is.
 */
export function fixFragments(f: Float32Array, hopSec: number, confirmed?: Uint8Array): Float32Array {
  const n = f.length, out = new Float32Array(f), maxLen = Math.round(0.12 / hopSec), reach = Math.round(0.2 / hopSec);
  const segs: { s: number; e: number; m: number }[] = [];
  for (let i = 0; i < n; ) {
    if (!Number.isFinite(f[i])) { i++; continue; }
    let e = i + 1; while (e < n && Number.isFinite(f[e]) && Math.abs(hzToMidi(f[e]) - hzToMidi(f[e - 1])) <= 6) e++;
    const v: number[] = []; for (let k = i; k < e; k++) v.push(hzToMidi(f[k]));
    segs.push({ s: i, e, m: median(v) }); i = e;
  }
  for (let k = 0; k < segs.length; k++) {
    const g = segs[k]; if (g.e - g.s >= maxLen) continue;
    const nb = [segs[k - 1], segs[k + 1]].filter(o => o && (o.s >= g.e ? o.s - g.e : g.s - o.e) <= reach && o.e - o.s >= 3)
      .sort((a, b) => (a.s >= g.e ? a.s - g.e : g.s - a.e) - (b.s >= g.e ? b.s - g.e : g.s - b.e));
    if (!nb.length || nb.some(o => Math.abs(g.m - o.m) < 7)) continue;
    const d = g.m - nb[0].m; if (d > 0 && mostly(confirmed, g.s, g.e)) continue; // a high flick the harmonics confirmed
    const oct = Math.abs(d - 12) < 2.5 ? 0.5 : Math.abs(d + 12) < 2.5 ? 2 : 0;
    for (let i = g.s; i < g.e; i++) out[i] = oct ? f[i] * oct : NaN;
  }
  return out;
}

/**
 * Sub-harmonic islands. In reverberant or breathy recordings YIN can lock onto half or a third of the true pitch for a
 * whole short stretch, cut off from the rest of the voice by pauses or a jump, where continuity cannot correct it
 * (e.g. 311 Hz read as 104 Hz). An island (voiced frames less than 150 ms apart with no jump over 6 semitones between
 * them, ≤ 1 s long) lying well below the voice around it (2.5 s either side, at least 0.25 s of it; more than 3 semitones
 * under its 25th percentile, so neighbouring islands with the same error cannot hide it) is multiplied back up by 2 if
 * that lands inside the range of the voice around it (25th–95th percentile, a little margin), otherwise by 3 if that
 * does (octave errors are the common ones). A brief blip (< 0.25 s) far from the voice
 * around it (over 9 semitones) and not related to it by such a ratio is removed. A genuinely low passage is left
 * alone: the voice around it is low too. A brief high blip the harmonics confirmed (see dropSubharmonics) is kept.
 * Returns the number of islands changed.
 */
export function fixSubharmonicIslands(f: Float32Array, hopSec: number, maxSec = 1, ctxSec = 2.5, confirmed?: Uint8Array): number {
  const n = f.length, ref = Float32Array.from(f), bridge = Math.round(0.15 / hopSec), ctx = Math.round(ctxSec / hopSec), minCtx = Math.round(0.25 / hopSec);
  const isl: [number, number][] = [];
  for (let i = 0; i < n; ) {
    if (!Number.isFinite(ref[i])) { i++; continue; }
    let e = i + 1, last = i;
    while (e < n && e - last <= bridge) { if (Number.isFinite(ref[e])) { if (Math.abs(hzToMidi(ref[e]) - hzToMidi(ref[last])) > 6) break; last = e; } e++; }
    isl.push([i, last + 1]); i = last + 1;
  }
  let changed = 0;
  for (const [s, e] of isl) {
    if ((e - s) * hopSec > maxSec) continue;
    const own: number[] = [], around: number[] = [];
    for (let k = s; k < e; k++) if (Number.isFinite(ref[k])) own.push(hzToMidi(ref[k]));
    for (let k = Math.max(0, s - ctx); k < Math.min(n, e + ctx); k++) if ((k < s || k >= e) && Number.isFinite(ref[k])) around.push(hzToMidi(ref[k]));
    if (own.length < 3 || around.length < minCtx) continue;
    around.sort((a, b) => a - b); const q = (p: number) => around[Math.floor(p * (around.length - 1))];
    const m = median(own), d = m - q(0.5); const inside = (v: number) => v >= q(0.25) - 1.5 && v <= q(0.95) + 1;
    const mul = m < q(0.25) - 3 ? (inside(m + 12) ? 2 : inside(m + 19.02) ? 3 : 0) : 0;
    if (mul) { for (let k = s; k < e; k++) if (Number.isFinite(f[k])) f[k] *= mul; changed++; }
    else if ((e - s) * hopSec < 0.25 && Math.abs(d) > 9 && !(d > 0 && mostly(confirmed, s, e))) { for (let k = s; k < e; k++) f[k] = NaN; changed++; }
  }
  return changed;
}

/**
 * Voicing hysteresis. Fast slides between notes raise YIN's aperiodicity (the period changes inside the analysis
 * window), so a few frames of a continuous voice can fail the voicing threshold. A short run of such frames
 * (≤ 120 ms) is kept when every frame was measured with a looser threshold, the sound is active, and the pitch
 * moves smoothly (≤ 3 semitones per frame; octave and fifth errors jump 12 and 7) from the voiced frame before to the voiced frame after. Measured values
 * only: nothing is interpolated, and silences, noise or octave jumps stay as gaps. Returns the frames restored.
 */
export function rescueGlides(f: Float32Array, raw: RawPitch, active: Uint8Array | null, cfg: AnalysisConfig, maxSec = 0.12, maxStep = 3): number {
  const n = f.length, hop = cfg.hopMs / 1000, maxLen = Math.round(maxSec / hop), relaxed = Math.min(0.6, cfg.maxAperiodicity + 0.25);
  const st = (hz: number) => 12 * Math.log2(hz); let restored = 0, i = 0;
  while (i < n) {
    if (Number.isFinite(f[i])) { i++; continue; }
    const s = i; while (i < n && !Number.isFinite(f[i])) i++; const e = i;
    if (s === 0 || e >= n || e - s > maxLen) continue;
    let prev = st(f[s - 1]), ok = true;
    for (let k = s; k < e && ok; k++) {
      const v = raw.f0[k]; ok = Number.isFinite(v) && v >= cfg.fminHz && v <= cfg.fmaxHz && raw.ap[k] <= relaxed && (!active || !!active[k]) && Math.abs(st(v) - prev) <= maxStep;
      if (ok) prev = st(v);
    }
    if (ok && Math.abs(st(f[e]) - prev) <= maxStep) { for (let k = s; k < e; k++) f[k] = raw.f0[k]; restored += e - s; }
  }
  return restored;
}

/**
 * Turns the tracked pitch into a reliable contour:
 *  1. reject frames that are aperiodic, silent or out of range
 *  2. fix short fragments left an octave off their neighbours, drop ones that fit neither (see fixFragments)
 *  3. drop isolated voiced blips shorter than 40 ms
 *  4. 3-point median smoothing inside voiced runs
 * Rejected frames stay NaN — we never interpolate pitch across them.
 */
export function cleanPitch(raw: RawPitch, active: Uint8Array | null, cfg: AnalysisConfig): FrameData['f0'] {
  const n = raw.f0.length; const f = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = raw.f0[i];
    const ok = Number.isFinite(v) && v >= cfg.fminHz && v <= cfg.fmaxHz && raw.ap[i] <= cfg.maxAperiodicity && (!active || active[i]);
    f[i] = ok ? v : NaN;
  }
  rescueGlides(f, raw, active, cfg);
  const out = fixFragments(f, cfg.hopMs / 1000, raw.confirmed);
  fixSubharmonicIslands(out, cfg.hopMs / 1000, 1, 2.5, raw.confirmed);
  const minRun = Math.max(2, Math.round(0.04 / (cfg.hopMs / 1000)));
  for (const [s, e] of voicedRuns(out)) if (e - s < minRun) for (let i = s; i < e; i++) out[i] = NaN;
  return medianFilter(out, 3);
}

// ---------------------------------------------------------------- spectral
export function computeSpectrogram(x: Float32Array, cfg: AnalysisConfig, onProgress?: Progress): Spectrogram {
  const N = cfg.specFftSize, hop = Math.round((cfg.specHopMs / 1000) * cfg.sampleRate);
  const fft = new FFT(N), w = hann(N), bins = N / 2;
  const frames = Math.max(1, Math.ceil(x.length / hop));
  const dbMin = -100, dbMax = -10;
  const data = new Uint8Array(frames * bins);
  const re = new Float64Array(N), im = new Float64Array(N);
  const norm = 2 / w.reduce((a, b) => a + b, 0);
  for (let f = 0; f < frames; f++) {
    const off = f * hop - (N >> 1);
    for (let i = 0; i < N; i++) { const k = off + i; re[i] = k >= 0 && k < x.length ? x[k] * w[i] : 0; im[i] = 0; }
    fft.forward(re, im);
    for (let b = 0; b < bins; b++) {
      const mag = Math.hypot(re[b], im[b]) * norm;
      const db = linToDb(mag);
      data[f * bins + b] = Math.max(0, Math.min(255, Math.round(((db - dbMin) / (dbMax - dbMin)) * 255)));
    }
    if (onProgress && (f & 255) === 0) onProgress('Spectrogram (STFT)', f / frames);
  }
  return { hopSec: hop / cfg.sampleRate, binHz: cfg.sampleRate / N, bins, frames, dbMin, dbMax, data };
}

const BANDS: [string, number, number][] = [
  ['0–300 Hz', 0, 300], ['300–800 Hz', 300, 800], ['0.8–1.5 kHz', 800, 1500],
  ['1.5–3 kHz', 1500, 3000], ['3–5 kHz', 3000, 5000], ['5–8 kHz', 5000, 8000],
];

export function spectralFeatures(spec: Spectrogram, f0: Float32Array, hopSec: number, ap: Float32Array) {
  const { bins, binHz, frames, data, dbMin, dbMax } = spec;
  const cents: number[] = [], bws: number[] = [], rolls: number[] = [], flats: number[] = [], bright: number[] = [];
  const bandAcc = new Array(BANDS.length).fill(0); let total = 0;
  const pw = new Float64Array(bins);
  for (let f = 0; f < frames; f++) {
    const pi = Math.round((f * spec.hopSec) / hopSec);
    if (pi >= f0.length || !Number.isFinite(f0[pi])) continue; // voiced frames only
    let sum = 0, wsum = 0, logSum = 0;
    for (let b = 1; b < bins; b++) {
      const db = dbMin + (data[f * bins + b] / 255) * (dbMax - dbMin);
      const p = Math.pow(10, db / 10); pw[b] = p; sum += p; wsum += p * b * binHz; logSum += Math.log(p + 1e-20);
    }
    if (sum <= 0) continue;
    const c = wsum / sum; cents.push(c);
    let v = 0; for (let b = 1; b < bins; b++) v += pw[b] * (b * binHz - c) ** 2; bws.push(Math.sqrt(v / sum));
    let acc = 0, ro = 0; for (let b = 1; b < bins; b++) { acc += pw[b]; if (acc >= 0.85 * sum) { ro = b * binHz; break; } } rolls.push(ro);
    flats.push(Math.exp(logSum / (bins - 1)) / (sum / (bins - 1)));
    let hi = 0; for (let b = Math.ceil(1500 / binHz); b < bins; b++) hi += pw[b]; bright.push(hi / sum);
    for (let k = 0; k < BANDS.length; k++) {
      const [, lo, hiHz] = BANDS[k]; let s = 0;
      for (let b = Math.max(1, Math.floor(lo / binHz)); b < Math.min(bins, Math.ceil(hiHz / binHz)); b++) s += pw[b];
      bandAcc[k] += s;
    }
    total += sum;
  }
  // HNR from YIN aperiodicity of voiced frames: HNR ≈ 10·log10((1−d)/d)
  const hnrs: number[] = [];
  for (let i = 0; i < f0.length; i++) if (Number.isFinite(f0[i])) { const d = Math.min(0.99, Math.max(0.001, ap[i])); hnrs.push(10 * Math.log10((1 - d) / d)); }
  return {
    centroidHz: median(cents), bandwidthHz: median(bws), rolloffHz: median(rolls), flatness: median(flats),
    brightness: median(bright), hnrDb: median(hnrs),
    bandEnergy: BANDS.map(([label, lo, hi], k) => ({ label, lo, hi, pct: total > 0 ? (bandAcc[k] / total) * 100 : 0 })),
  };
}

// ---------------------------------------------------------------- structure
/**
 * Breaks in the voice that the loudness-based segmentation misses: in reverberant rooms, over background sound, or in
 * recordings whose pauses were edited out, a breath leaves no silence, only a stretch with no pitch. Such a stretch
 * ends a phrase when it is a clear breath (≥ 0.3 s and ≥ 6 dB quieter than the voice, both parts ≥ 1 s). A phrase still
 * longer than 8 s is then split at its longest breaks in pitch (≥ 0.15 s, longer and quieter first) while both parts
 * stay ≥ 2 s, so long recitations can be practised phrase by phrase. Boundaries are only ever placed in real breaks.
 */
export function splitAtBreaks(ranges: [number, number][], f0: Float32Array, rmsDb: Float32Array, hopSec: number): [number, number][] {
  const voicedDb: number[] = []; for (let q = 0; q < f0.length; q++) if (Number.isFinite(f0[q])) voicedDb.push(rmsDb[q]);
  if (voicedDb.length < 20) return ranges;
  const voice = median(voicedDb), sec = (n: number) => n * hopSec;
  const gapsIn = (s: number, e: number) => {
    const out: { a: number; b: number; quiet: number }[] = [];
    for (let q = s; q < e; ) {
      if (Number.isFinite(f0[q])) { q++; continue; }
      let r = q; while (r < e && !Number.isFinite(f0[r])) r++;
      if (q > s && r < e && sec(r - q) >= 0.15) { const d: number[] = []; for (let k = q; k < r; k++) d.push(rmsDb[k]); out.push({ a: q, b: r, quiet: voice - median(d) }); }
      q = r;
    }
    return out;
  };
  const cut = (s: number, e: number, ok: (g: { a: number; b: number; quiet: number }, s: number, e: number) => boolean, rank: (g: { a: number; b: number; quiet: number }) => number): [number, number][] => {
    const best = gapsIn(s, e).filter(g => ok(g, s, e)).sort((x, y) => rank(y) - rank(x))[0];
    return best ? [...cut(s, best.a, ok, rank), ...cut(best.b, e, ok, rank)] : [[s, e]];
  };
  const breaths = ranges.flatMap(([s, e]) => cut(s, e, (g, a, b) => sec(g.b - g.a) >= 0.3 && g.quiet >= 6 && sec(g.a - a) >= 1 && sec(b - g.b) >= 1, g => g.quiet + 10 * sec(g.b - g.a)));
  const long = (g: { a: number; b: number }, a: number, b: number) => sec(b - a) > 8 && sec(g.a - a) >= 2 && sec(b - g.b) >= 2;
  return breaths.flatMap(([s, e]) => cut(s, e, long, g => sec(g.b - g.a) + 0.02 * Math.max(0, g.quiet)));
}

export function segmentPhrases(active: Uint8Array, f0: Float32Array, rmsDb: Float32Array, hopSec: number, minPauseMs: number) {
  const minPause = Math.round(minPauseMs / 1000 / hopSec), minPhrase = Math.round(0.25 / hopSec);
  // close short gaps
  const act = new Uint8Array(active); let i = 0;
  while (i < act.length) {
    if (!act[i]) { let j = i; while (j < act.length && !act[j]) j++; if (i > 0 && j < act.length && j - i < minPause) act.fill(1, i, j); i = j; } else i++;
  }
  let ranges: [number, number][] = [];
  for (let k = 0, s = -1; k <= act.length; k++) {
    const on = k < act.length && act[k] === 1;
    if (on && s < 0) s = k; else if (!on && s >= 0) { if (k - s >= minPhrase) ranges.push([s, k]); s = -1; }
  }
  ranges = splitAtBreaks(ranges, f0, rmsDb, hopSec);
  const phrases: Phrase[] = []; const pauses: Pause[] = [];
  for (const [s, k] of ranges) {
    const hz: number[] = [], db: number[] = []; let v = 0;
    for (let q = s; q < k; q++) { db.push(rmsDb[q]); if (Number.isFinite(f0[q])) { hz.push(f0[q]); v++; } }
    const midi = hz.map(h => hzToMidi(h));
    phrases.push({ start: s * hopSec, end: k * hopSec, duration: (k - s) * hopSec, medianHz: median(hz), rangeSemis: midi.length > 4 ? percentile(midi, 95) - percentile(midi, 5) : 0, meanDb: mean(db), voicedPct: (v / (k - s)) * 100 });
  }
  for (let p = 1; p < phrases.length; p++) {
    const st = phrases[p - 1].end, en = phrases[p].start, d = en - st;
    pauses.push({ start: st, end: en, duration: d, kind: d < 0.5 ? 'short' : d < 1.6 ? 'breath' : 'section' });
  }
  return { phrases, pauses };
}

export function computePeaks(x: Float32Array, sr: number, perSec = 200): Peaks {
  const step = Math.max(1, Math.round(sr / perSec)); const n = Math.ceil(x.length / step);
  const min = new Float32Array(n), max = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    let lo = 0, hi = 0; const e = Math.min(x.length, (k + 1) * step);
    for (let i = k * step; i < e; i++) { const v = x[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
    min[k] = lo; max[k] = hi;
  }
  return { perSec: sr / step, min, max };
}

export function pitchStats(f0: Float32Array, a4: number): PitchStats {
  const v = finiteValues(f0); const midi = v.map(h => hzToMidi(h, a4));
  const ms = midi.length ? Math.floor(Math.min(...midi)) : 0, me = midi.length ? Math.ceil(Math.max(...midi)) : 0;
  const counts = new Array(Math.max(0, me - ms + 1)).fill(0);
  for (const m of midi) counts[Math.min(counts.length - 1, Math.max(0, Math.round(m) - ms))]++;
  const p2 = percentile(v, 2), p98 = percentile(v, 98);
  return {
    voicedFrames: v.length,
    min: v.length ? Math.min(...v) : NaN, max: v.length ? Math.max(...v) : NaN,
    p2, p98, p15: percentile(v, 15), p85: percentile(v, 85),
    mean: mean(v), median: median(v),
    rangeSemis: v.length ? 12 * Math.log2(Math.max(...v) / Math.min(...v)) : 0,
    robustRangeSemis: v.length ? 12 * Math.log2(p98 / p2) : 0,
    stdSemis: std(midi) || 0,
    histogram: { midiStart: ms, counts }, pitchClass24: pitchClass24(f0, a4),
  };
}

export function localStability(f0: Float32Array, hopSec: number, winSec = 0.2): number {
  const w = Math.max(3, Math.round(winSec / hopSec)); const sds: number[] = [];
  for (const [s, e] of voicedRuns(f0)) {
    for (let i = s; i + w <= e; i += Math.ceil(w / 2)) {
      const c: number[] = []; for (let k = i; k < i + w; k++) c.push(1200 * Math.log2(f0[k]));
      sds.push(std(c));
    }
  }
  return sds.length ? median(sds) : NaN;
}

// ---------------------------------------------------------------- main
export function analyzeSignal(x: Float32Array, source: SourceInfo, cfg: AnalysisConfig, onProgress?: Progress): Analysis {
  const t0 = Date.now(); const sr = cfg.sampleRate; const hopSec = cfg.hopMs / 1000;
  onProgress?.('Preprocessing', 0);
  // DC removal + peak normalisation (for analysis only; quality is measured before normalising)
  let dc = 0; for (let i = 0; i < x.length; i++) dc += x[i]; dc /= Math.max(1, x.length);
  let peak = 0, clip = 0, sumSq = 0, run = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i] - dc; const a = Math.abs(v); if (a > peak) peak = a; sumSq += v * v;
    if (Math.abs(x[i]) >= 0.985) { run++; if (run === 3) clip += 3; else if (run > 3) clip++; } else run = 0;
  }
  const g = peak > 1e-6 ? 0.9 / peak : 1;
  const y = new Float32Array(x.length); for (let i = 0; i < x.length; i++) y[i] = (x[i] - dc) * g;

  onProgress?.('Energy & voice activity', 0.05);
  const rmsRaw = rmsContour(x, sr, hopSec); // un-normalised levels (dBFS) for reporting
  const vad = detectActivity(rmsRaw, hopSec);
  const raw = trackPitchRaw(y, cfg, vad.active, (s, f) => onProgress?.(s, 0.08 + f * 0.6));
  const f0 = cleanPitch(raw, vad.active, cfg);
  const conf = new Float32Array(f0.length);
  for (let i = 0; i < f0.length; i++) conf[i] = Number.isFinite(f0[i]) ? 1 - raw.ap[i] : 0;

  onProgress?.('Spectrogram (STFT)', 0.7);
  const spec = computeSpectrogram(y, cfg, (s, f) => onProgress?.(s, 0.7 + f * 0.2));

  onProgress?.('Vocal characteristics', 0.92);
  const timbreRaw = spectralFeatures(spec, f0, hopSec, raw.ap);
  const voicedDb: number[] = []; for (let i = 0; i < f0.length; i++) if (Number.isFinite(f0[i])) voicedDb.push(rmsRaw[i]);
  const timbre: TimbreStats = { ...timbreRaw, dynamicRangeDb: voicedDb.length ? percentile(voicedDb, 95) - percentile(voicedDb, 10) : 0, loudnessStdDb: std(voicedDb) || 0 };

  const { sustained, notes } = analyseSustained(f0, conf, hopSec, cfg.a4Hz);
  const transitions = buildTransitions(notes);
  const { phrases, pauses } = segmentPhrases(vad.active, f0, rmsRaw, hopSec, cfg.minPauseMs);
  const pitch = pitchStats(f0, cfg.a4Hz);

  const vib = sustained.filter(s => s.vibrato);
  const longSus = sustained.filter(s => s.end - s.start >= 0.6);
  const phraseDur = phrases.map(p => p.duration);
  const control: ControlStats = {
    stabilityCents: localStability(f0, hopSec),
    jitterCents: sustained.length ? median(sustained.map(s => s.jitterCents)) : NaN,
    sustainedCount: sustained.length,
    sustainedStdCents: sustained.length ? median(sustained.map(s => s.stdCents)) : NaN,
    endDropCents: longSus.length ? median(longSus.map(s => s.endDropCents)) : NaN,
    transitionCount: transitions.length,
    smoothTransitionPct: transitions.length ? (transitions.filter(t => t.smooth).length / transitions.length) * 100 : NaN,
    medianTransitionVelocity: transitions.length ? median(transitions.map(t => t.velocity)) : NaN,
    vibratoPresentPct: longSus.length ? (vib.filter(s => s.end - s.start >= 0.6).length / longSus.length) * 100 : 0,
    vibratoRateHz: vib.length ? median(vib.map(s => s.vibrato!.rateHz)) : NaN,
    vibratoExtentCents: vib.length ? median(vib.map(s => s.vibrato!.extentCents)) : NaN,
    phraseCount: phrases.length, phraseMeanSec: mean(phraseDur), phraseCv: phraseDur.length > 1 ? std(phraseDur) / mean(phraseDur) : 0,
    pauseCount: pauses.length, pauseMeanSec: mean(pauses.map(p => p.duration)),
    breathPauseCount: pauses.filter(p => p.kind === 'breath').length,
  };

  let activeFrames = 0; for (const a of vad.active) activeFrames += a;
  const voicedPct = (pitch.voicedFrames / f0.length) * 100;
  const snr = vad.speechLevelDb - vad.noiseFloorDb;
  const clippingPct = (clip / Math.max(1, x.length)) * 100;
  const qNotes: string[] = [];
  // The background is the level of the quietest moments. A recitation with almost no pauses (continuous voice, echo, edited
  // breaths) has no quiet moments: its "background" is then just the quieter voice, so it says nothing about noise.
  // Measurable when there are clearly quiet moments, or real pauses (stretches of ≥ 0.4 s with no pitch, whatever fills them).
  let quiet = 0; for (let i = 0; i < rmsRaw.length; i++) if (rmsRaw[i] < vad.speechLevelDb - 15) quiet++;
  let pauseFrames = 0; for (let i = 0; i < f0.length; ) { if (Number.isFinite(f0[i])) { i++; continue; } let j = i; while (j < f0.length && !Number.isFinite(f0[j])) j++; if ((j - i) * hopSec >= 0.4) pauseFrames += j - i; i = j; }
  const backgroundMeasured = quiet / Math.max(1, rmsRaw.length) >= 0.05 || pauseFrames * hopSec >= Math.max(0.5, 0.03 * f0.length * hopSec);
  const clarityVals: number[] = []; for (let i = 0; i < conf.length; i++) if (Number.isFinite(f0[i])) clarityVals.push(conf[i]);
  const pitchClarity = clarityVals.length ? median(clarityVals) : 0;
  if (!backgroundMeasured) qNotes.push('This recording has almost no pauses, so the background sound could not be measured; the rating is based on how clearly the pitch could be read.');
  else if (snr < 15) qNotes.push('The background is loud compared with the voice, so pitch and tone readings are less reliable.');
  if (clippingPct > 0.05) qNotes.push('Some moments were too loud for the microphone and got distorted (clipping), which affects the tone readings.');
  if (linToDb(peak) < -30) qNotes.push('The recording is very quiet.');
  if (voicedPct < 15) qNotes.push('Very little clearly pitched voice was found.');
  const rating: QualityReport['rating'] = backgroundMeasured
    ? (snr >= 25 && clippingPct < 0.05 && voicedPct >= 20 ? 'good' : snr >= 15 && clippingPct < 0.5 ? 'fair' : 'poor')
    : (pitchClarity >= 0.85 && voicedPct >= 40 && clippingPct < 0.05 ? 'good' : pitchClarity >= 0.75 && voicedPct >= 20 && clippingPct < 0.5 ? 'fair' : 'poor');
  const quality: QualityReport = {
    peakDb: linToDb(peak), rmsDb: linToDb(Math.sqrt(sumSq / Math.max(1, x.length))),
    noiseFloorDb: vad.noiseFloorDb, speechLevelDb: vad.speechLevelDb, snrDb: snr, clippingPct,
    silencePct: (1 - activeFrames / Math.max(1, f0.length)) * 100, voicedPct, rating, notes: qNotes, backgroundMeasured, pitchClarity,
  };

  const confVals: number[] = []; for (let i = 0; i < conf.length; i++) if (Number.isFinite(f0[i])) confVals.push(conf[i]);
  const meanConf = confVals.length ? mean(confVals) : 0;
  const reasons: string[] = [];
  if (meanConf < 0.75) reasons.push('In many moments the pitch was hard to read (noise, a breathy voice or echo).');
  if (pitch.voicedFrames < 300) reasons.push('Less than 3 seconds of the recording had a clear pitch.');
  if (rating === 'poor') reasons.push('The recording quality is poor.');
  const confidence: Confidence = { meanVoicedConf: meanConf, level: reasons.length === 0 ? 'high' : reasons.length === 1 ? 'medium' : 'low', reasons };

  onProgress?.('Done', 1);
  return {
    version: ANALYSIS_VERSION, createdAt: Date.now(), config: cfg, source, quality,
    frames: { hopSec, f0, conf, rmsDb: rmsRaw }, peaks: computePeaks(x, sr),
    spectrogram: spec, pitch, notes, transitions, sustained, phrases, pauses, control, timbre, confidence,
    processingMs: Date.now() - t0,
  };
}

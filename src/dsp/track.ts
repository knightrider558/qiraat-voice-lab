// Display tracks for the voice visualisation. Pure data built from real analyses:
// semitone contour (NaN in silence/unreliable frames), confidence and normalised loudness.
import type { Analysis, Comparison } from './types';
import { interpMap } from './compare';
import { median, percentile } from './stats';

export interface VoiceTrack {
  hop: number; t0: number; semis: Float32Array; conf: Float32Array; energy: Float32Array; voiced: Uint8Array;
  medianHz: number; range: [number, number]; duration: number;
  levels: PitchLevel[];   // pitches the reciter rests on (from held notes), low → high
  profile: Float32Array;  // time spent at each pitch, PROFILE_BINS rows from range[0] up to range[1], max 1
  holds: Hold[];          // held notes (sustained segments) with their steadiness and vibrato
  notes: NoteBlock[];     // every note: where the pitch stays put, from about 0.12 s
  registers: Registers;   // where the low and high voice begin, around the home pitch
}

/** A note: a stretch where the pitch stays put. `semis` relative to the track's median. */
export interface NoteBlock { start: number; end: number; semis: number; }
/** Semitone bounds (relative to the track's median): below `low` is the low voice, above `high` the high voice. */
export interface Registers { low: number; high: number; }
export type Register = 'high' | 'middle' | 'low';
export const REGISTER_HALF = 3.5; // the middle voice spans the home pitch ± 3.5 semitones (about a fifth)
export const NOTE_TOL = 0.5;      // a note sung within half a semitone of the reciter's counts as on pitch
/** On pitch: within NOTE_TOL once rounded to the tenth of a semitone shown on the chart (so a note shown as ±0.5 is never marked off). */
export const onPitch = (off: number) => Math.round(Math.abs(off) * 10) / 10 <= NOTE_TOL;
export const registerOf = (semis: number, r: Registers): Register => (semis > r.high ? 'high' : semis < r.low ? 'low' : 'middle');

/**
 * Split a pitch contour into notes: runs where every frame stays within `tolCents` of the run's mean
 * and the pitch drifts less than `maxDriftCents` from its first third to its last (so slides are not notes).
 */
export function noteBlocks(f0: ArrayLike<number>, hop: number, medHz: number, minSec = 0.12, tolCents = 50, maxDriftCents = 35): NoteBlock[] {
  const out: NoteBlock[] = []; const n = f0.length; const minLen = Math.max(3, Math.round(minSec / hop));
  const c = (k: number) => 1200 * Math.log2(f0[k] / medHz); let i = 0;
  while (i < n) {
    if (!(f0[i] > 0)) { i++; continue; }
    let sum = c(i), cnt = 1, e = i + 1;
    while (e < n && f0[e] > 0 && Math.abs(c(e) - sum / cnt) <= tolCents) { sum += c(e); cnt++; e++; }
    if (e - i >= minLen) {
      const third = Math.max(1, Math.floor((e - i) / 3)); let a = 0, b = 0; for (let k = 0; k < third; k++) { a += c(i + k); b += c(e - 1 - k); }
      if (Math.abs(b - a) / third <= maxDriftCents) { out.push({ start: i * hop, end: e * hop, semis: sum / cnt / 100 }); i = e; continue; }
    }
    i++;
  }
  return out;
}

/** How a note was sung: the median offset in semitones over the note (positive = higher), or null if there was too little voice during it. */
export function noteOffset(nb: NoteBlock, times: ArrayLike<number>, semis: ArrayLike<number>): number | null {
  let lo = 0, hi = times.length; while (lo < hi) { const m = (lo + hi) >> 1; if (times[m] < nb.start) lo = m + 1; else hi = m; }
  const v: number[] = []; let tot = 0;
  for (let k = lo; k < times.length && times[k] <= nb.end; k++) { tot++; if (Number.isFinite(semis[k])) v.push(semis[k]); }
  if (tot < 3 || v.length < Math.max(3, tot * 0.4)) return null;
  v.sort((p, q) => p - q); return v[v.length >> 1] - nb.semis;
}

/** A pitch the voice keeps returning to. `share` is the fraction of held-note time spent there. */
export interface PitchLevel { semis: number; hz: number; share: number; home: boolean; }
export interface Hold { start: number; end: number; semis: number; stdCents: number; vibrato: { rateHz: number; extentCents: number } | null; }

export const PROFILE_BINS = 160;

function gaussSmooth(v: Float32Array, sigma: number): Float32Array {
  const R = Math.ceil(sigma * 3); const k: number[] = []; for (let i = -R; i <= R; i++) k.push(Math.exp(-(i * i) / (2 * sigma * sigma)));
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) { let s = 0; for (let j = -R; j <= R; j++) { const q = i + j; if (q >= 0 && q < v.length) s += v[q] * k[j + R]; } out[i] = s; }
  return out;
}

/** Distribution of pitch over [lo, hi] semitones (row 0 = lo), smoothed by ~0.2 st and scaled so the peak is 1. */
export function pitchProfile(semis: ArrayLike<number>, lo: number, hi: number, bins = PROFILE_BINS): Float32Array {
  const raw = new Float32Array(bins); const k = bins / (hi - lo);
  for (let i = 0; i < semis.length; i++) { const s = semis[i]; if (!Number.isFinite(s)) continue; const b = Math.floor((s - lo) * k); if (b >= 0 && b < bins) raw[b]++; }
  const out = gaussSmooth(raw, Math.max(0.8, 0.2 * k)); let m = 0; for (const x of out) if (x > m) m = x;
  if (m > 0) for (let i = 0; i < bins; i++) out[i] /= m;
  return out;
}

/**
 * The pitch levels a reciter rests on: peaks in the pitch distribution of held notes (sustained segments),
 * at least 70 cents apart. No tuning system is assumed, so maqam steps such as three-quarter tones land
 * where the reciter actually puts them. The most-used level is marked `home`.
 */
export function pitchLevels(a: Pick<Analysis, 'frames' | 'sustained'>, medHz: number, max = 7): PitchLevel[] {
  const f0 = a.frames.f0, h = a.frames.hopSec; const vals: number[] = [];
  for (const sg of a.sustained) for (let i = Math.max(0, Math.floor(sg.start / h)); i < Math.min(f0.length, Math.ceil(sg.end / h)); i++) if (Number.isFinite(f0[i])) vals.push(12 * Math.log2(f0[i] / medHz));
  if (vals.length < 20) return [];
  let lo = Infinity, hi = -Infinity; for (const v of vals) { if (v < lo) lo = v; if (v > hi) hi = v; } lo -= 1; hi += 1;
  const step = 0.05, n = Math.ceil((hi - lo) / step); const hist = new Float32Array(n);
  for (const v of vals) hist[Math.min(n - 1, Math.floor((v - lo) / step))]++;
  const sm = gaussSmooth(hist, 4); let top = 0; for (const x of sm) if (x > top) top = x;
  const peaks: number[] = []; for (let i = 1; i < n - 1; i++) if (sm[i] >= sm[i - 1] && sm[i] > sm[i + 1] && sm[i] >= 0.12 * top) peaks.push(i);
  peaks.sort((p, q) => sm[q] - sm[p]);
  const kept: number[] = []; for (const p of peaks) { const s = lo + (p + 0.5) * step; if (kept.every(k => Math.abs(k - s) >= 0.7)) kept.push(s); if (kept.length >= max) break; }
  const levels = kept.map(c => { let sum = 0, cnt = 0; for (const v of vals) if (Math.abs(v - c) <= 0.35) { sum += v; cnt++; } const s = cnt ? sum / cnt : c; return { semis: s, hz: medHz * 2 ** (s / 12), share: cnt / vals.length, home: false }; })
    .filter(l => l.share >= 0.03).sort((p, q) => p.semis - q.semis);
  if (levels.length) levels.reduce((b, l) => (l.share > b.share ? l : b)).home = true;
  return levels;
}

/** Light moving-average smoothing inside voiced runs only (never bridges gaps). */
export function smoothRuns(v: Float32Array, k = 2): Float32Array {
  const out = new Float32Array(v.length).fill(NaN);
  for (let i = 0; i < v.length; i++) {
    if (!Number.isFinite(v[i])) continue; let s = 0, n = 0;
    for (let j = i - k; j <= i + k; j++) { if (j < 0 || j >= v.length) continue; if (!Number.isFinite(v[j])) { if (j < i) { s = 0; n = 0; continue; } else break; } s += v[j]; n++; }
    out[i] = s / n;
  }
  return out;
}

export function sectionMedianHz(a: Analysis, start = 0, end = a.source.durationSec): number {
  const h = a.frames.hopSec; const v: number[] = [];
  for (let i = Math.max(0, Math.floor(start / h)); i < Math.min(a.frames.f0.length, Math.ceil(end / h)); i++) if (Number.isFinite(a.frames.f0[i])) v.push(a.frames.f0[i]);
  return v.length ? median(v) : 150;
}

export function energyOf(a: Analysis): Float32Array {
  const lo = a.quality.noiseFloorDb, hi = Math.max(lo + 10, a.quality.speechLevelDb);
  return a.frames.rmsDb.map(d => Math.max(0, Math.min(1, (d - lo) / (hi - lo))));
}

/** Reference track, in semitones from the reference median. */
export function buildRefTrack(a: Analysis): VoiceTrack {
  const med = sectionMedianHz(a);
  const raw = a.frames.f0.map(f => (Number.isFinite(f) ? 12 * Math.log2(f / med) : NaN));
  const semis = smoothRuns(raw);
  const fin = Array.from(semis).filter(Number.isFinite);
  let lo = fin.length ? percentile(fin, 1) : -6, hi = fin.length ? percentile(fin, 99) : 6;
  const pad = Math.max(2.5, (hi - lo) * 0.18); lo -= pad; hi += pad; if (hi - lo < 9) { const c = (hi + lo) / 2; lo = c - 4.5; hi = c + 4.5; }
  const energy = energyOf(a); const thr = 0.12;
  const voiced = new Uint8Array(raw.length); for (let i = 0; i < raw.length; i++) voiced[i] = Number.isFinite(raw[i]) ? 2 : energy[i] > thr ? 1 : 0; // 2 pitched, 1 active-unpitched, 0 silence
  const holds = a.sustained.map(s => ({ start: s.start, end: s.end, semis: 12 * Math.log2(s.meanHz / med), stdCents: s.stdCents, vibrato: s.vibrato }));
  const levels = pitchLevels(a, med); const home = levels.find(l => l.home)?.semis ?? 0;
  return { hop: a.frames.hopSec, t0: 0, semis, conf: a.frames.conf, energy, voiced, medianHz: med, range: [lo, hi], duration: a.source.durationSec,
    levels, profile: pitchProfile(semis, lo, hi), holds, notes: noteBlocks(a.frames.f0, a.frames.hopSec, med),
    registers: { low: home - REGISTER_HALF, high: home + REGISTER_HALF } };
}

export type PitchMode = 'shape' | 'exact';

/**
 * The user's take re-timed onto the reference timeline through the DTW path.
 * 'shape' expresses the user in semitones from their own median (follows the melody in their natural register);
 * 'exact' uses the reference median (shows true pitch difference).
 */
export function buildUserReviewTrack(user: Analysis, cmp: Comparison, refMedHz: number, mode: PitchMode) {
  const us = cmp.userSection!; const h = user.frames.hopSec;
  const s = Math.max(0, Math.floor(us.start / h)), e = Math.min(user.frames.f0.length, Math.ceil(us.end / h));
  const userMed = sectionMedianHz(user, us.start, us.end); const base = mode === 'shape' ? userMed : refMedHz;
  const energyAll = energyOf(user);
  const n = e - s; const times = new Float32Array(n), raw = new Float32Array(n), energy = new Float32Array(n), conf = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const i = s + k; times[k] = interpMap(cmp.path.user, cmp.path.ref, i * h);
    const f = user.frames.f0[i]; raw[k] = Number.isFinite(f) ? 12 * Math.log2(f / base) : NaN; energy[k] = energyAll[i]; conf[k] = user.frames.conf[i];
  }
  return { times, semis: smoothRuns(raw), energy, conf, userMedHz: userMed, baseHz: base, relative: mode === 'shape' };
}

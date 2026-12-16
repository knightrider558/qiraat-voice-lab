import { Analysis, Comparison, DeviationRegion, Metric, PhraseComparison } from './types';
import { dtwMultiscale } from './dtw';
import { analyseSustained, buildTransitions } from './notes';
import { localStability, pitchStats, spectralFeatures } from './analyze';
import { hzToMidi, mean, median, pearson, percentile, std } from './stats';

const FEAT_HOP = 0.02; // 20 ms alignment resolution

export interface RegionSummary {
  start: number; end: number; medianHz: number; rangeSemis: number; stabilityCents: number;
  sustainedStdCents: number; jitterCents: number; endDropCents: number; smoothPct: number; transVelocity: number;
  phraseMeanSec: number; phraseCv: number; pauseMeanSec: number; phraseCount: number;
  dynamicRangeDb: number; loudnessStdDb: number; centroidHz: number; brightness: number; hnrDb: number;
  vibratoPct: number; snrDb: number; clippingPct: number; voicedPct: number;
}

/** Recomputes the characteristic summary for a time window of an analysis. */
export function summarizeRegion(a: Analysis, start: number, end: number): RegionSummary {
  const hop = a.frames.hopSec; const s = Math.max(0, Math.floor(start / hop)), e = Math.min(a.frames.f0.length, Math.ceil(end / hop));
  const f0 = a.frames.f0.slice(s, e), conf = a.frames.conf.slice(s, e), db = a.frames.rmsDb.slice(s, e);
  const ps = pitchStats(f0, a.config.a4Hz);
  const { sustained, notes } = analyseSustained(f0, conf, hop, a.config.a4Hz);
  const tr = buildTransitions(notes);
  const phrases = a.phrases.filter(p => p.end > start && p.start < end);
  const pauses = a.pauses.filter(p => p.start >= start && p.end <= end);
  const vdb: number[] = []; for (let i = 0; i < f0.length; i++) if (Number.isFinite(f0[i])) vdb.push(db[i]);
  let timbre = { centroidHz: NaN, brightness: NaN, hnrDb: NaN };
  if (a.spectrogram) {
    const sp = a.spectrogram; const fs = Math.floor(start / sp.hopSec), fe = Math.min(sp.frames, Math.ceil(end / sp.hopSec));
    const sub = { ...sp, frames: Math.max(0, fe - fs), data: sp.data.subarray(fs * sp.bins, fe * sp.bins) };
    const ap = new Float32Array(conf.length); for (let i = 0; i < ap.length; i++) ap[i] = 1 - conf[i];
    // spectral frame k of `sub` corresponds to absolute time (fs+k)*hop; shift f0 accordingly
    const shift = Math.round((fs * sp.hopSec - s * hop) / hop);
    const f0s = new Float32Array(f0.length).fill(NaN); for (let i = 0; i < f0.length; i++) { const k = i + shift; if (k >= 0 && k < f0.length) f0s[i] = f0[k]; }
    const t = spectralFeatures(sub, f0s, hop, ap); timbre = { centroidHz: t.centroidHz, brightness: t.brightness, hnrDb: t.hnrDb };
  }
  const longSus = sustained.filter(x => x.end - x.start >= 0.6);
  const pd = phrases.map(p => Math.min(p.end, end) - Math.max(p.start, start));
  return {
    start, end, medianHz: ps.median, rangeSemis: ps.robustRangeSemis, stabilityCents: localStability(f0, hop),
    sustainedStdCents: sustained.length ? median(sustained.map(x => x.stdCents)) : NaN,
    jitterCents: sustained.length ? median(sustained.map(x => x.jitterCents)) : NaN,
    endDropCents: longSus.length ? median(longSus.map(x => x.endDropCents)) : NaN,
    smoothPct: tr.length ? (tr.filter(t => t.smooth).length / tr.length) * 100 : NaN,
    transVelocity: tr.length ? median(tr.map(t => t.velocity)) : NaN,
    phraseMeanSec: mean(pd), phraseCv: pd.length > 1 ? std(pd) / mean(pd) : 0, phraseCount: phrases.length,
    pauseMeanSec: pauses.length ? mean(pauses.map(p => p.duration)) : NaN,
    dynamicRangeDb: vdb.length ? percentile(vdb, 95) - percentile(vdb, 10) : NaN, loudnessStdDb: std(vdb) || 0,
    ...timbre,
    vibratoPct: longSus.length ? (longSus.filter(x => x.vibrato).length / longSus.length) * 100 : 0,
    snrDb: a.quality.snrDb, clippingPct: a.quality.clippingPct, voicedPct: f0.length ? (ps.voicedFrames / f0.length) * 100 : 0,
  };
}

/** First and last frame with voice activity (trims leading/trailing silence of user takes). */
export function activeExtent(a: Analysis): [number, number] {
  if (a.phrases.length) return [Math.max(0, a.phrases[0].start - 0.05), a.phrases[a.phrases.length - 1].end + 0.05];
  return [0, a.source.durationSec];
}

interface Feat { rel: Float32Array; e: Float32Array; }

function features(a: Analysis, start: number, end: number, medHz: number, step: number): Feat {
  const hop = a.frames.hopSec; const per = Math.max(1, Math.round(step / hop));
  const s = Math.floor(start / hop), e = Math.min(a.frames.f0.length, Math.ceil(end / hop));
  const n = Math.max(1, Math.ceil((e - s) / per));
  const rel = new Float32Array(n).fill(NaN), en = new Float32Array(n);
  const dbAll: number[] = []; for (let i = s; i < e; i++) dbAll.push(a.frames.rmsDb[i]);
  const dm = mean(dbAll), ds = std(dbAll) || 1;
  for (let k = 0; k < n; k++) {
    const v: number[] = []; let d = 0, c = 0;
    for (let i = s + k * per; i < Math.min(e, s + (k + 1) * per); i++) { if (Number.isFinite(a.frames.f0[i])) v.push(a.frames.f0[i]); d += a.frames.rmsDb[i]; c++; }
    if (v.length * 2 >= c && v.length) rel[k] = 12 * Math.log2(median(v) / medHz);
    en[k] = c ? (d / c - dm) / ds : 0;
  }
  return { rel, e: en };
}

function frameCost(A: Feat, B: Feat) {
  return (i: number, j: number) => {
    const a = A.rel[i], b = B.rel[j]; const de = Math.abs(A.e[i] - B.e[j]);
    const av = Number.isFinite(a), bv = Number.isFinite(b);
    if (av && bv) return Math.min(Math.abs(a - b), 6) / 3 + 0.35 * de;
    if (av !== bv) return 1.2 + 0.35 * de;
    return 0.35 * de;
  };
}

function decimate(F: Feat, f: number): Feat {
  const n = Math.ceil(F.rel.length / f); const rel = new Float32Array(n).fill(NaN), e = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const v: number[] = []; let s = 0, c = 0;
    for (let i = k * f; i < Math.min(F.rel.length, (k + 1) * f); i++) { if (Number.isFinite(F.rel[i])) v.push(F.rel[i]); s += F.e[i]; c++; }
    if (v.length * 2 >= c && v.length) rel[k] = median(v); e[k] = c ? s / c : 0;
  }
  return { rel, e };
}

export function interpMap(xs: Float32Array, ys: Float32Array, x: number): number {
  if (!xs.length) return x; if (x <= xs[0]) return ys[0] + (x - xs[0]); if (x >= xs[xs.length - 1]) return ys[ys.length - 1] + (x - xs[xs.length - 1]);
  let lo = 0, hi = xs.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (xs[mid] <= x) lo = mid; else hi = mid; }
  // xs can have repeats (vertical steps); average the matching y range
  if (xs[hi] === xs[lo]) return ys[lo];
  return ys[lo] + ((ys[hi] - ys[lo]) * (x - xs[lo])) / (xs[hi] - xs[lo]);
}

const valAt = (f0: Float32Array, hop: number, t: number) => { const k = Math.round(t / hop); return k >= 0 && k < f0.length ? f0[k] : NaN; };

/**
 * Stretches (≥ 200 ms, no gap over 120 ms) where the difference between the voices, smoothed over ±3 aligned pairs,
 * stays beyond `thr` cents on the same side. `diff` is in cents (user − reference) per aligned pair at times `pairT`
 * (reference) and `pairU` (user). Used for both the relative (register removed) and the absolute comparison.
 */
export function deviationRegions(pairT: number[], pairU: number[], diff: number[], thr: number, kind: DeviationRegion['kind']): DeviationRegion[] {
  const out: DeviationRegion[] = [];
  const sm = diff.map((_, k) => { let s = 0, c = 0; for (let q = Math.max(0, k - 3); q <= Math.min(diff.length - 1, k + 3); q++) { s += diff[q]; c++; } return s / c; });
  let st = -1;
  const flush = (end: number) => {
    if (st < 0) return; const t0 = pairT[st], t1 = pairT[end];
    if (t1 - t0 >= 0.2) { const m = mean(sm.slice(st, end + 1)); out.push({ refStart: t0, refEnd: t1, userStart: pairU[st], userEnd: pairU[end], meanCents: m, direction: m > 0 ? 'higher' : 'lower', kind }); }
    st = -1;
  };
  for (let k = 0; k < sm.length; k++) {
    const beyond = Math.abs(sm[k]) > thr; const gapBreak = k > 0 && pairT[k] - pairT[k - 1] > 0.12;
    if (st >= 0 && (gapBreak || !beyond || Math.sign(sm[k]) !== Math.sign(sm[st]))) flush(k - 1);
    if (beyond && st < 0) st = k;
  }
  flush(sm.length - 1);
  return out;
}

export interface CompareOptions { refSection?: { start: number; end: number } | null; userSection?: { start: number; end: number } | null; deviationCents?: number; }

export function compareAnalyses(ref: Analysis, user: Analysis, opts: CompareOptions = {}): Comparison {
  const rs = opts.refSection ?? { start: 0, end: ref.source.durationSec };
  const [ua, ub] = activeExtent(user); const us = opts.userSection ?? { start: ua, end: ub };
  const devThr = opts.deviationCents ?? 120;
  const R = summarizeRegion(ref, rs.start, rs.end), U = summarizeRegion(user, us.start, us.end);
  const refMed = R.medianHz, userMed = U.medianHz;
  const registerOffset = Number.isFinite(refMed) && Number.isFinite(userMed) ? 12 * Math.log2(userMed / refMed) : 0;

  const FA = features(ref, rs.start, rs.end, refMed || 150, FEAT_HOP), FB = features(user, us.start, us.end, userMed || 150, FEAT_HOP);
  const path = dtwMultiscale(FA.rel.length, FB.rel.length, f => (f === 1 ? frameCost(FA, FB) : frameCost(decimate(FA, f), decimate(FB, f))), 5, 12, 0.8);
  const P = path.i.length;
  const refT = new Float32Array(P), userT = new Float32Array(P);
  for (let k = 0; k < P; k++) { refT[k] = rs.start + path.i[k] * FEAT_HOP; userT[k] = us.start + path.j[k] * FEAT_HOP; }

  // pairwise measurements along the path
  const rh = ref.frames.hopSec, uh = user.frames.hopSec;
  const relA: number[] = [], relB: number[] = [], absC: number[] = [], pairT: number[] = [], pairU: number[] = [];
  const eA: number[] = [], eB: number[] = []; let agree = 0, dirN = 0;
  const dir = (f0: Float32Array, hop: number, t: number) => {
    const a = valAt(f0, hop, t - 0.05), b = valAt(f0, hop, t + 0.05);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null; const d = 12 * Math.log2(b / a); return d > 0.25 ? 1 : d < -0.25 ? -1 : 0;
  };
  for (let k = 0; k < P; k++) {
    const ta = refT[k], tb = userT[k];
    const a = valAt(ref.frames.f0, rh, ta), b = valAt(user.frames.f0, uh, tb);
    eA.push(ref.frames.rmsDb[Math.min(ref.frames.rmsDb.length - 1, Math.round(ta / rh))]); eB.push(user.frames.rmsDb[Math.min(user.frames.rmsDb.length - 1, Math.round(tb / uh))]);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      relA.push(12 * Math.log2(a / refMed)); relB.push(12 * Math.log2(b / userMed)); absC.push(1200 * Math.log2(b / a)); pairT.push(ta); pairU.push(tb);
      const da = dir(ref.frames.f0, rh, ta), db = dir(user.frames.f0, uh, tb);
      if (da !== null && db !== null) { dirN++; if (da === db) agree++; }
    }
  }
  const relDiff = relA.map((x, k) => (relB[k] - x) * 100);
  const relative = {
    correlation: pearson(relA, relB), maeCents: relDiff.length ? mean(relDiff.map(Math.abs)) : NaN,
    directionAgreementPct: dirN ? (agree / dirN) * 100 : NaN, pairs: relA.length,
  };
  const absolute = { maeCents: absC.length ? mean(absC.map(Math.abs)) : NaN, medianOffsetCents: absC.length ? median(absC) : NaN };

  // deviation regions (relative, smoothed)
  const deviations = deviationRegions(pairT, pairU, relDiff, devThr, 'relative');

  // per-phrase comparison (reference phrases inside the section)
  const phrases: PhraseComparison[] = [];
  const refPhrases = ref.phrases.filter(p => p.end > rs.start && p.start < rs.end);
  refPhrases.forEach(p => {
    const idx = ref.phrases.indexOf(p); // numbered across the whole recitation, so "phrase N" matches the chart in every view
    const a0 = Math.max(p.start, rs.start), a1 = Math.min(p.end, rs.end);
    const u0 = interpMap(refT, userT, a0), u1 = interpMap(refT, userT, a1);
    const ia: number[] = [], ib: number[] = [];
    for (let k = 0; k < pairT.length; k++) if (pairT[k] >= a0 && pairT[k] <= a1) { ia.push(relA[k]); ib.push(relB[k]); }
    const mae = ia.length ? mean(ia.map((x, k) => Math.abs(ib[k] - x) * 100)) : NaN;
    const rangeOf = (v: number[]) => (v.length > 4 ? percentile(v, 95) - percentile(v, 5) : 0);
    phrases.push({ index: idx, refStart: a0, refEnd: a1, userStart: u0, userEnd: u1, refDuration: a1 - a0, userDuration: u1 - u0, durationRatio: (u1 - u0) / (a1 - a0), relMaeCents: mae, correlation: pearson(ia, ib), voicedPairs: ia.length, refRangeSemis: rangeOf(ia), userRangeSemis: rangeOf(ib) });
  });
  const scored = phrases.filter(p => p.voicedPairs >= 15 && Number.isFinite(p.relMaeCents)).sort((x, y) => x.relMaeCents - y.relMaeCents);
  const medMae = median(scored.map(p => p.relMaeCents));
  const weakest = scored.slice(-3).reverse().filter(p => p.relMaeCents >= Math.max(40, medMae * 1.3)).map(p => p.index);
  const strongest = scored.filter(p => !weakest.includes(p.index)).slice(0, 3).map(p => p.index);
  const phraseConsistencyCents = scored.length > 1 ? std(scored.map(p => p.relMaeCents)) : NaN;

  const M = (key: string, label: string, r: number, u: number, unit: string, method: string): Metric => ({ key, label, ref: Number.isFinite(r) ? r : null, user: Number.isFinite(u) ? u : null, unit, diff: Number.isFinite(r) && Number.isFinite(u) ? u - r : null, method });
  const metrics: Metric[] = [
    M('medianHz', 'Median pitch', refMed, userMed, 'Hz', 'Median F0 of voiced frames (YIN). Differences here reflect vocal register, not error.'),
    M('range', 'Pitch range (robust)', R.rangeSemis, U.rangeSemis, 'st', '98th − 2nd percentile of F0, in semitones.'),
    M('stability', 'Local pitch variability', R.stabilityCents, U.stabilityCents, '¢', 'Median standard deviation of pitch over 200 ms windows inside voiced runs. Lower = steadier.'),
    M('sustainedStd', 'Sustained-vowel variability', R.sustainedStdCents, U.sustainedStdCents, '¢', 'Median pitch standard deviation inside sustained-pitch segments (≥250 ms).'),
    M('jitter', 'Frame-to-frame fluctuation', R.jitterCents, U.jitterCents, '¢', 'Median |Δ pitch| between consecutive 10 ms frames inside sustained segments.'),
    M('endDrop', 'Pitch change at end of held notes', R.endDropCents, U.endDropCents, '¢', 'Median pitch of the last 150 ms minus the rest of segments ≥600 ms. Negative = falling.'),
    M('smooth', 'Smooth transitions', R.smoothPct, U.smoothPct, '%', 'Share of connected note-to-note moves slower than 40 st/s or smaller than 2 st.'),
    M('velocity', 'Transition speed', R.transVelocity, U.transVelocity, 'st/s', 'Median interval ÷ transition time between consecutive stable notes.'),
    M('phraseMean', 'Mean phrase duration', R.phraseMeanSec, U.phraseMeanSec, 's', 'Voice-activity segments separated by pauses ≥220 ms.'),
    M('phraseCv', 'Phrase length variation', R.phraseCv, U.phraseCv, 'CV', 'Coefficient of variation (std/mean) of phrase durations.'),
    M('pauseMean', 'Mean pause duration', R.pauseMeanSec, U.pauseMeanSec, 's', 'Average silence between phrases.'),
    M('dynRange', 'Dynamic range', R.dynamicRangeDb, U.dynamicRangeDb, 'dB', '95th − 10th percentile of frame loudness during voiced frames.'),
    M('loudStd', 'Loudness variation', R.loudnessStdDb, U.loudnessStdDb, 'dB', 'Standard deviation of voiced-frame RMS level.'),
    M('centroid', 'Spectral centroid', R.centroidHz, U.centroidHz, 'Hz', 'Power-weighted mean frequency of voiced frames. Microphones strongly affect this.'),
    M('brightness', 'Energy above 1.5 kHz', R.brightness * 100, U.brightness * 100, '%', 'Fraction of voiced spectral power above 1.5 kHz.'),
    M('hnr', 'Periodicity (HNR estimate)', R.hnrDb, U.hnrDb, 'dB', 'Derived from YIN aperiodicity d: 10·log10((1−d)/d). Lower suggests breathier or noisier voice.'),
    M('vibrato', 'Held notes with vibrato', R.vibratoPct, U.vibratoPct, '%', 'Share of ≥600 ms segments with a 3.5–8 Hz pitch oscillation of ≥12 ¢.'),
    M('energyCorr', 'Loudness-contour correlation', NaN, pearson(eA, eB), 'r', 'Pearson r between aligned loudness contours (reference vs you). 1 = same shape.'),
  ];

  // decimate stored path
  const keep = Math.max(1, Math.ceil(P / 4000)); const pr: number[] = [], pu: number[] = [];
  for (let k = 0; k < P; k += keep) { pr.push(refT[k]); pu.push(userT[k]); }
  if (pr[pr.length - 1] !== refT[P - 1]) { pr.push(refT[P - 1]); pu.push(userT[P - 1]); }

  return {
    createdAt: Date.now(), section: rs, userSection: us, registerOffsetSemis: registerOffset,
    path: { ref: Float32Array.from(pr), user: Float32Array.from(pu) }, metrics, relative, absolute,
    phrases, deviations, strongest, weakest, phraseConsistencyCents,
    methodology: [
      'Both recordings are pitch-tracked with YIN at 10 ms hops; frames that are silent, aperiodic or octave outliers are discarded, never interpolated.',
      'Alignment: multiscale dynamic time warping on 20 ms frames using register-normalised pitch (semitones from each voice\'s own median) and z-scored loudness, so different tempos and pauses line up. A step penalty (0.8) on non-diagonal moves stops the warp from hiding a wrong pitch by stretching time onto a neighbouring note.',
      'Relative comparison measures contour shape after removing each voice\'s register; absolute comparison measures the actual frequency difference in cents.',
      `Deviation regions are stretches ≥200 ms where the smoothed relative difference exceeds ${devThr} cents (${(devThr / 100).toFixed(1)} semitones).`,
      'Direction agreement counts aligned frames where both voices move the same way (up, down or level within ±0.25 st over 100 ms).',
    ],
    limitations: [
      'These are acoustic measurements. They do not assess Tajweed, pronunciation of letters, or correctness of recitation.',
      'Scores describe similarity to one reference performance, not quality. A different but valid style will show as "deviation".',
      'DTW always finds an alignment; if the two recordings are not the same passage the comparison is meaningless.',
      'Microphone, room and distance change timbre measurements (centroid, brightness, HNR) more than voice technique does.',
    ],
  };
}

// How far each compared phrase can be trusted, and how it compares in either pitch view. Everything here is derived
// from a stored comparison (its DTW path) and the two analyses, so it also works for takes saved before it existed.
import type { Analysis, Comparison, DeviationRegion } from './types';
import { deviationRegions, interpMap } from './compare';
import { mean, median } from './stats';
import { sectionMedianHz } from './track';

/** relative: melody shape, each voice measured from its own typical pitch. absolute: the actual frequencies. */
export type CompareMode = 'relative' | 'absolute';
export type AlignConfidence = 'high' | 'medium' | 'low';

export interface PhraseAssessment {
  index: number; t0: number; t1: number; u0: number; u1: number;
  pairs: number;            // aligned moments where both voices have a pitch
  relMaeCents: number;      // mean |difference| with each voice's register removed
  absMaeCents: number;      // mean |difference| of the actual pitches
  absMedianCents: number;   // typical signed difference of the actual pitches (+ = you higher)
  voicing: number;          // share of aligned moments where both voices agree on sound vs silence (0..1)
  tempo: number;            // this phrase's duration ratio over the take's typical ratio (1 = your usual pace)
  stallSec: number;         // longest stretch where the alignment held one voice still while the other moved on
  confidence: AlignConfidence; reasons: string[];
  /** The take ended before this phrase was finished (live takes stop with the reciter; a learner may also stop early). */
  cutOff: boolean;
}

const STEP = 0.02;
const valAt = (a: Analysis, t: number) => { const k = Math.round(t / a.frames.hopSec); return k >= 0 && k < a.frames.f0.length ? a.frames.f0[k] : NaN; };

/** Aligned samples every 20 ms of reference time over [t0, t1]: reference time, user time and both pitches. */
export function alignedPairs(ref: Analysis, user: Analysis, cmp: Comparison, t0: number, t1: number) {
  const out: { t: number; u: number; r: number; v: number }[] = [];
  for (let t = t0; t <= t1 + 1e-9; t += STEP) { const u = interpMap(cmp.path.ref, cmp.path.user, t); out.push({ t, u, r: valAt(ref, t), v: valAt(user, u) }); }
  return out;
}

export function assessPhrases(ref: Analysis, user: Analysis, cmp: Comparison): PhraseAssessment[] {
  const sec = cmp.section ?? { start: 0, end: ref.source.durationSec }, us = cmp.userSection ?? { start: 0, end: user.source.durationSec };
  const refMed = sectionMedianHz(ref, sec.start, sec.end), userMed = sectionMedianHz(user, us.start, us.end);
  const ratios = cmp.phrases.filter(p => p.refDuration > 0.8 && Number.isFinite(p.durationRatio)).map(p => p.durationRatio);
  const pace = ratios.length ? median(ratios) : 1;
  return cmp.phrases.map(p => {
    const S = alignedPairs(ref, user, cmp, p.refStart, p.refEnd);
    const rel: number[] = [], abs: number[] = []; let agree = 0, sounding = 0;
    for (const s of S) {
      const rv = Number.isFinite(s.r), uv = Number.isFinite(s.v);
      if (rv || uv) { sounding++; if (rv && uv) agree++; }
      if (rv && uv) { abs.push(1200 * Math.log2(s.v / s.r)); rel.push(100 * (12 * Math.log2(s.v / userMed) - 12 * Math.log2(s.r / refMed))); }
    }
    // the longest run where one voice's time stood still (< 1 frame of movement per 20 ms) while the other's moved on
    let stall = 0, run = 0;
    for (let k = 1; k < S.length; k++) { const du = S[k].u - S[k - 1].u; if (du < 0.25 * STEP || du > 4 * STEP) { run += Math.min(du > 4 * STEP ? du : STEP, 1); stall = Math.max(stall, run); } else run = 0; }
    const voicing = sounding ? agree / sounding : 0, tempo = Number.isFinite(p.durationRatio) ? p.durationRatio / pace : NaN;
    const reasons: string[] = [];
    let level = 0; // 0 high, 1 medium, 2 low
    const flag = (l: number, why: string) => { level = Math.max(level, l); reasons.push(why); };
    // a take that ends inside this phrase, with much less of it recited than the pace elsewhere, was cut off: say that, not "could not line up"
    const cutOff = p.userEnd >= us.end - 0.2 && Number.isFinite(tempo) && tempo < 0.67;
    if (cutOff) flag(2, 'the recording stopped before this phrase was finished');
    else if (voicing < 0.5) flag(2, 'your voice and the reciter\'s rarely sound at the same aligned moments');
    else if (voicing < 0.7) flag(1, 'your voice is silent for part of where the reciter sounds');
    if (cutOff) { /* timing and stretching follow from the cut */ }
    else if (Number.isFinite(tempo) && (tempo < 0.5 || tempo > 2)) flag(2, `this phrase took ${tempo < 1 ? 'far less' : 'far more'} time than your pace elsewhere`);
    else if (Number.isFinite(tempo) && (tempo < 0.67 || tempo > 1.5)) flag(1, `this phrase took ${tempo < 1 ? 'less' : 'more'} time than your pace elsewhere`);
    if (cutOff) { /* see above */ }
    else if (stall > 0.6) flag(2, 'the timing had to be stretched a lot to line this phrase up');
    else if (stall > 0.35) flag(1, 'the timing had to be stretched to line this phrase up');
    return {
      index: p.index, t0: p.refStart, t1: p.refEnd, u0: p.userStart, u1: p.userEnd, pairs: abs.length,
      relMaeCents: rel.length ? mean(rel.map(Math.abs)) : NaN, absMaeCents: abs.length ? mean(abs.map(Math.abs)) : NaN, absMedianCents: abs.length ? median(abs) : NaN,
      voicing, tempo, stallSec: stall, confidence: (['high', 'medium', 'low'] as const)[level], reasons, cutOff,
    };
  });
}

/** Deviation regions of the actual pitches (absolute view), by the same rule as the relative ones. */
export function absoluteDeviations(ref: Analysis, user: Analysis, cmp: Comparison, thrCents: number): DeviationRegion[] {
  const sec = cmp.section ?? { start: 0, end: ref.source.durationSec };
  const T: number[] = [], U: number[] = [], D: number[] = [];
  for (const s of alignedPairs(ref, user, cmp, sec.start, sec.end)) if (Number.isFinite(s.r) && Number.isFinite(s.v)) { T.push(s.t); U.push(s.u); D.push(1200 * Math.log2(s.v / s.r)); }
  return deviationRegions(T, U, D, thrCents, 'absolute');
}

/**
 * DTW always finds some alignment. When most phrases cannot be lined up with confidence, or the melodies have nothing
 * in common, the take is probably not the same passage (or not a recitation of it) and no feedback should be given.
 */
export function passageCheck(cmp: Comparison, A: PhraseAssessment[]): { related: boolean; reason: string | null } {
  const measured = A.filter(a => a.pairs >= 15);
  if (measured.length < 2) return { related: true, reason: null };
  const low = measured.filter(a => a.confidence === 'low').length / measured.length;
  if (low >= 0.6) return { related: false, reason: 'Most phrases could not be lined up with the reciter, so this take may not be the same passage.' };
  if (Number.isFinite(cmp.relative.correlation) && cmp.relative.correlation < 0.15 && cmp.relative.maeCents > 300)
    return { related: false, reason: 'Your melody and the reciter\'s have almost nothing in common here, so this take may not be the same passage.' };
  return { related: true, reason: null };
}

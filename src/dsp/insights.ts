// Located, plain-language observations for the review screen. Every insight is derived
// from measured contours along the DTW alignment; nothing is generated without evidence.
import type { Analysis, Comparison } from './types';
import { interpMap } from './compare';
import { describeHz } from './notes';
import { median, std } from './stats';
import { sectionMedianHz } from './track';

export type InsightKind = 'match' | 'higher' | 'lower' | 'transition' | 'sustained' | 'phrase' | 'noisy';
export interface Insight {
  id: string; kind: InsightKind; t0: number; t1: number; u0: number; u1: number;
  title: string; observation: string; reference: string; you: string; improvement: string; exercise: string;
  weight: number; phrase: number | null;
}

export const KIND_LABEL: Record<InsightKind, string> = {
  match: 'Followed closely', higher: 'Pitch higher', lower: 'Pitch lower', transition: 'Pitch transition',
  sustained: 'Sustained vowel', phrase: 'Phrase length', noisy: 'Hard to hear',
};

export const clock = (t: number) => { const m = Math.floor(t / 60), s = Math.floor(t % 60); return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`; };

export function sizeWords(cents: number): string {
  const c = Math.abs(cents);
  if (c < 70) return 'slightly'; if (c < 150) return 'about a semitone'; if (c < 250) return 'about two semitones'; return `about ${Math.round(c / 100)} semitones`;
}
const noteName = (hz: number, a4 = 440) => (Number.isFinite(hz) ? describeHz(hz, a4).label : '—');
const wobble = (c: number) => (c < 15 ? 'very steady' : c < 30 ? 'steady' : c < 55 ? 'wavering a little' : 'wavering noticeably');

function hzIn(a: Analysis, t0: number, t1: number): number[] {
  const h = a.frames.hopSec; const v: number[] = [];
  for (let i = Math.max(0, Math.floor(t0 / h)); i < Math.min(a.frames.f0.length, Math.ceil(t1 / h)); i++) if (Number.isFinite(a.frames.f0[i])) v.push(a.frames.f0[i]);
  return v;
}

/** Time for a pitch move: 25%→75% crossing time ×2 on the contour (semitones) in [t0,t1]. */
function moveShape(a: Analysis, t0: number, t1: number, med: number) {
  const before = hzIn(a, t0 - 0.15, t0 + 0.02), after = hzIn(a, t1 - 0.02, t1 + 0.15);
  if (before.length < 3 || after.length < 3) return null;
  const s0 = 12 * Math.log2(median(before) / med), s1 = 12 * Math.log2(median(after) / med); const iv = s1 - s0;
  const h = a.frames.hopSec; let c25 = NaN, c75 = NaN;
  for (let i = Math.floor((t0 - 0.1) / h); i <= Math.ceil((t1 + 0.1) / h); i++) {
    const f = a.frames.f0[i]; if (!Number.isFinite(f)) continue; const s = 12 * Math.log2(f / med); const p = iv !== 0 ? (s - s0) / iv : 0;
    if (!Number.isFinite(c25) && p >= 0.25) c25 = i * h; if (!Number.isFinite(c75) && p >= 0.75) { c75 = i * h; break; }
  }
  const dur = Number.isFinite(c25) && Number.isFinite(c75) ? Math.max(0.02, (c75 - c25) * 2) : NaN;
  return { interval: iv, dur };
}

export function buildInsights(ref: Analysis, user: Analysis, cmp: Comparison): Insight[] {
  const sec = cmp.section!, us = cmp.userSection!; const toU = (t: number) => interpMap(cmp.path.ref, cmp.path.user, t);
  const refMed = sectionMedianHz(ref, sec.start, sec.end), userMed = sectionMedianHz(user, us.start, us.end);
  const phraseAt = (t: number) => { const i = cmp.phrases.findIndex(p => t >= p.refStart - 0.05 && t <= p.refEnd + 0.05); return i < 0 ? null : cmp.phrases[i].index; };
  const a4 = ref.config.a4Hz; const out: Insight[] = []; let n = 0;
  const add = (x: Omit<Insight, 'id' | 'phrase'>) => out.push({ ...x, id: `i${++n}`, phrase: phraseAt((x.t0 + x.t1) / 2) });

  // 1 — higher / lower (relative contour, register removed)
  for (const d of cmp.deviations) {
    const rh = median(hzIn(ref, d.refStart, d.refEnd)), uh = median(hzIn(user, d.userStart, d.userEnd));
    const up = d.direction === 'higher';
    add({ kind: up ? 'higher' : 'lower', t0: d.refStart, t1: d.refEnd, u0: d.userStart, u1: d.userEnd, weight: Math.abs(d.meanCents) / 100 * (d.refEnd - d.refStart + 0.3),
      title: up ? 'Pitch higher' : 'Pitch lower',
      observation: `Compared with the reciter's melody, your voice sat ${sizeWords(d.meanCents)} ${up ? 'higher' : 'lower'} here (after matching both voices to their own natural pitch).`,
      reference: `Holds around ${noteName(rh, a4)} at this point`, you: `Around ${noteName(uh, a4)}: ${up ? 'higher' : 'lower'} within your own melody than the reciter is within theirs`,
      improvement: up ? 'Let the voice settle lower at this point, staying relaxed; listen for where the reciter lands.' : 'Lift a little at this point without pushing; listen for where the reciter rises.',
      exercise: 'Loop this section at 0.75×: listen twice, hum the melody once, then recite it.' });
  }

  // 2 — sustained vowels: reference steady, user wavering
  for (const s of ref.sustained) {
    const dur = s.end - s.start; if (dur < 0.45 || s.start < sec.start || s.end > sec.end || s.stdCents > 30) continue;
    const u0 = toU(s.start), u1 = toU(s.end); const uh = hzIn(user, u0, u1); const frames = Math.max(1, (u1 - u0) / user.frames.hopSec);
    if (uh.length < 0.6 * frames || uh.length < 20) continue;
    if (cmp.deviations.some(d => d.refStart < s.end && s.start < d.refEnd)) continue; // already explained as higher/lower
    const mid = hzIn(user, u0 + 0.15 * (u1 - u0), u1 - 0.15 * (u1 - u0)); if (mid.length < 12) continue;
    const um = median(mid); const uc = mid.map(h => 1200 * Math.log2(h / um)); const mad = median(uc.map(Math.abs)) * 1.4826; const uStd = Math.min(std(uc) || 0, mad * 1.25 + 5);
    if (uStd > Math.max(35, s.stdCents + 15)) add({ kind: 'sustained', t0: s.start, t1: s.end, u0, u1, weight: (uStd - s.stdCents) / 30 * dur,
      title: 'Sustained vowel', observation: 'Your pitch fluctuated while holding this vowel, where the reciter stays steady.',
      reference: `Held ${wobble(s.stdCents)} for ${dur.toFixed(1)} s`, you: `Held ${wobble(uStd)}`,
      improvement: 'Keep one comfortable pitch with slow, even breath; relax the throat and jaw.', exercise: 'Hold “aa” for 6 seconds on a comfortable pitch, 5 times, watching the gold line stay flat. Then repeat this section.' });
  }

  // 3 — transitions that differ
  for (const tr of ref.transitions) {
    if (tr.start < sec.start || tr.end > sec.end || Math.abs(tr.intervalSemis) < 1.5) continue;
    const r = moveShape(ref, tr.start, tr.end, refMed); const u = moveShape(user, toU(tr.start), toU(tr.end), userMed);
    if (!r || !u || !Number.isFinite(r.dur)) continue;
    const dir = r.interval > 0 ? 'upward' : 'downward';
    let obs = '', you = '';
    if (Math.sign(u.interval) !== Math.sign(r.interval) || Math.abs(u.interval) < 0.4 * Math.abs(r.interval)) { obs = `The reciter moves ${dir} here; your voice ${Math.sign(u.interval) !== Math.sign(r.interval) && Math.abs(u.interval) > 0.7 ? 'moved the other way' : 'barely moved'}.`; you = `${Math.abs(u.interval) < 0.7 ? 'Stayed almost level' : `Moved ${u.interval > 0 ? 'up' : 'down'} ${sizeWords(u.interval * 100)}`}`; }
    else if (Number.isFinite(u.dur) && u.dur < 0.5 * r.dur && r.dur >= 0.08) { obs = `Your voice moved ${dir} more abruptly than the reference.`; you = 'A quick jump between the two pitches'; }
    else if (Number.isFinite(u.dur) && u.dur > 2.2 * r.dur && u.dur > 0.3) { obs = `Your voice glided ${dir} more slowly than the reference.`; you = 'A long, slow slide between the two pitches'; }
    else continue;
    add({ kind: 'transition', t0: tr.start - 0.12, t1: tr.end + 0.12, u0: toU(tr.start - 0.12), u1: toU(tr.end + 0.12), weight: 0.9,
      title: 'Pitch transition', observation: obs, reference: `Moves ${dir} ${sizeWords(r.interval * 100)} in about ${(r.dur * 1000).toFixed(0)} ms`, you,
      improvement: 'Practise a smooth, controlled move between two comfortable pitches, matching the reciter\'s pace.', exercise: 'Glide slowly between the two pitches on “ng” 6 times, then replay this section at 0.75× and echo it.' });
  }

  // 4 — phrases ended early (relative to overall tempo)
  const ratios = cmp.phrases.filter(p => p.refDuration > 0.8).map(p => p.durationRatio).filter(Number.isFinite);
  const tempo = ratios.length ? median(ratios) : 1;
  for (const p of cmp.phrases) {
    if (p.refDuration < 1 || !Number.isFinite(p.durationRatio)) continue; const rel = p.durationRatio / tempo;
    if (rel < 0.75) add({ kind: 'phrase', t0: p.refStart, t1: p.refEnd, u0: p.userStart, u1: p.userEnd, weight: (1 - rel) * 2,
      title: 'Phrase length', observation: 'You finished this phrase sooner than the reciter, relative to your overall pace.',
      reference: `Phrase lasts ${p.refDuration.toFixed(1)} s`, you: `Lasted ${p.userDuration.toFixed(1)} s`,
      improvement: 'Plan the breath before this phrase and let the air out slowly so the ending stays supported.', exercise: 'Inhale for 4 counts, then exhale on “sss” for 15 counts, 4 times. Then recite this phrase on one breath at 0.75×.' });
  }

  // 5 — user audio too noisy / unpitched while the reciter is clearly voiced
  {
    const h = user.frames.hopSec; const thr = user.quality.noiseFloorDb + 8; let st = -1;
    const i0 = Math.floor(us.start / h), i1 = Math.min(user.frames.f0.length, Math.ceil(us.end / h));
    for (let i = i0; i <= i1; i++) {
      const bad = i < i1 && !Number.isFinite(user.frames.f0[i]) && user.frames.rmsDb[i] > thr;
      if (bad && st < 0) st = i;
      else if (!bad && st >= 0) {
        if ((i - st) * h >= 0.8) {
          const r0 = interpMap(cmp.path.user, cmp.path.ref, st * h), r1 = interpMap(cmp.path.user, cmp.path.ref, i * h);
          const rv = hzIn(ref, r0, r1).length * ref.frames.hopSec;
          if (rv > 0.6 * (r1 - r0)) add({ kind: 'noisy', t0: r0, t1: r1, u0: st * h, u1: i * h, weight: 0.6,
            title: 'Hard to hear', observation: 'Your recording was too noisy or breathy here to measure pitch reliably, so this part is not evaluated.',
            reference: 'Clearly voiced', you: 'Sound present, but no clear pitch', improvement: 'Record somewhere quieter, a hand-span from the microphone, with fully voiced vowels.', exercise: 'Repeat this section in a quiet room and compare again.' });
        }
        st = -1;
      }
    }
  }

  // keep the most important issues, de-duplicate overlaps of the same kind
  const issues = out.sort((a, b) => b.weight - a.weight).filter((x, i, arr) => !arr.slice(0, i).some(y => y.kind === x.kind && x.t0 < y.t1 && y.t0 < x.t1)).slice(0, 8);

  // 6 — positives: phrases followed closely, without an issue inside
  const goods = cmp.phrases.filter(p => p.voicedPairs >= 15 && p.relMaeCents < 55 && !issues.some(x => x.t0 < p.refEnd && p.refStart < x.t1 && x.kind !== 'noisy'))
    .sort((a, b) => a.relMaeCents - b.relMaeCents).slice(0, 3)
    .map((p): Insight => ({ id: `g${p.index}`, kind: 'match', t0: p.refStart, t1: p.refEnd, u0: p.userStart, u1: p.userEnd, weight: 0, phrase: p.index,
      title: 'Followed closely', observation: 'Your melody followed the reciter\'s closely through this phrase: rises, falls and held notes line up.',
      reference: 'Melody of this phrase', you: `Within ${sizeWords(p.relMaeCents)} on average`, improvement: 'Keep this phrase as your model for how the others should feel.', exercise: 'Record the next phrase with the same calm focus.' }));
  return [...issues, ...goods].sort((a, b) => a.t0 - b.t0);
}

export interface SummaryLine { kind: InsightKind; text: string; items: Insight[]; }

/** Share of the compared voice (weighted by voiced frames) in phrases that followed the reciter closely: the headline's rule, as a number. */
export interface MatchScore { pct: number; close: number; total: number; }

/** How each compared phrase went, by the same rule as the headline: close = contour within 60¢ on average and no issue marked in it. */
export interface PhraseVerdict { index: number; t0: number; t1: number; verdict: 'close' | 'work' | 'na'; maeCents: number; voicedPairs: number; durationRatio: number; }
export function phraseVerdicts(ins: Insight[], cmp: Comparison): PhraseVerdict[] {
  const flagged = (p: { refStart: number; refEnd: number }) => ins.some(i => i.kind !== 'match' && i.kind !== 'noisy' && i.t0 < p.refEnd && p.refStart < i.t1);
  return cmp.phrases.map(p => ({ index: p.index, t0: p.refStart, t1: p.refEnd, maeCents: p.relMaeCents, voicedPairs: p.voicedPairs, durationRatio: p.durationRatio,
    verdict: p.voicedPairs < 15 ? 'na' : p.relMaeCents < 60 && !flagged(p) ? 'close' : 'work' }));
}

export function summarize(ins: Insight[], cmp: Comparison, user: Analysis): { headline: string; lines: SummaryLine[]; score: MatchScore | null } {
  const by = (k: InsightKind) => ins.filter(i => i.kind === k);
  const scored = cmp.phrases.filter(p => p.voicedPairs >= 15);
  const flagged = (p: { refStart: number; refEnd: number }) => ins.some(i => i.kind !== 'match' && i.kind !== 'noisy' && i.t0 < p.refEnd && p.refStart < i.t1);
  const closeSet = scored.filter(p => p.relMaeCents < 60 && !flagged(p)); const close = closeSet.length;
  const pairs = (l: typeof scored) => l.reduce((a, p) => a + p.voicedPairs, 0);
  const score: MatchScore | null = scored.length ? { pct: Math.round((100 * pairs(closeSet)) / Math.max(1, pairs(scored))), close, total: scored.length } : null;
  const headline = scored.length === 0 ? 'There was not enough clear voice in your take to compare the melody.'
    : close === scored.length ? 'Your melody followed the reciter closely throughout.'
    : close === 0 ? 'Your melody took a different path from the reciter in most phrases. The markers show where to start.'
    : `Your melody followed the reciter closely in ${close} of ${scored.length} phrases.`;
  const lines: SummaryLine[] = [];
  const L = (k: InsightKind, one: string, many: (n: number) => string) => { const it = by(k); if (it.length) lines.push({ kind: k, text: it.length === 1 ? one : many(it.length), items: it }); };
  L('match', 'Where your voice followed the reference', () => 'Where your voice followed the reference');
  L('higher', 'Where your pitch was higher', () => 'Where your pitch was higher');
  L('lower', 'Where your pitch was lower', () => 'Where your pitch was lower');
  L('transition', 'Where a transition differed', () => 'Where transitions differed');
  L('sustained', 'Where a sustained vowel was unstable', () => 'Where sustained vowels were unstable');
  L('phrase', 'Where a phrase ended early', () => 'Where phrases ended early');
  L('noisy', 'Where your recording was too noisy to evaluate', () => 'Where your recording was too noisy to evaluate');
  if (user.quality.rating === 'poor' && !by('noisy').length) lines.push({ kind: 'noisy', text: 'Your recording was noisy overall, so treat these results as rough', items: [] });
  return { headline, lines, score };
}

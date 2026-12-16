// Located, plain-language observations for the review screen. Every insight is derived
// from measured contours along the DTW alignment; nothing is generated without evidence.
import type { Analysis, Comparison } from './types';
import { interpMap } from './compare';
import { describeHz } from './notes';
import { median, std } from './stats';
import { sectionMedianHz } from './track';
import { absoluteDeviations, assessPhrases, passageCheck, CompareMode, PhraseAssessment } from './assess';

export type InsightKind = 'match' | 'higher' | 'lower' | 'transition' | 'sustained' | 'phrase' | 'noisy';
export interface Insight {
  id: string; kind: InsightKind; t0: number; t1: number; u0: number; u1: number;
  title: string; observation: string; reference: string; you: string; improvement: string; exercise: string;
  /** why it may matter for practice (plain language, no judgement of Tajweed or correctness) */
  why: string;
  weight: number; phrase: number | null;
}

export interface ReviewOptions {
  mode?: CompareMode;                      // which comparison the pitch insights and verdicts use (default relative)
  deviationCents?: number;                 // threshold for a pitch difference region (absolute view; the relative one is stored)
  assessments?: PhraseAssessment[];        // per-phrase alignment confidence (computed when omitted)
  excluded?: number[];                     // phrases the learner left out because the alignment looked wrong
}

const WHY = {
  relative: 'Each voice is measured from its own natural pitch, so this is about the shape of the melody: where the reciter rises or settles within the phrase, in your own range.',
  absolute: 'This view compares actual pitch, so it also includes the natural difference between your voice and the reciter\'s. Match it only where that is comfortable for you.',
  sustained: 'A steady held tone is much of what makes the reciter\'s long vowels sound calm and even; a wavering one draws attention to itself.',
  transition: 'How the voice moves between pitches gives the melody its character. Matching the pace of each move makes your recitation follow the model more closely.',
  phrase: 'Ending a phrase early often means the breath ran short, which can rush or weaken its last words.',
  noisy: 'Without a clear pitch nothing here could be measured, so no feedback is given for this part. This is about the recording, not your recitation.',
  match: 'A phrase that already follows the model is a useful reference for how the others should feel.',
};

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

export function buildInsights(ref: Analysis, user: Analysis, cmp: Comparison, opts: ReviewOptions = {}): Insight[] {
  const sec = cmp.section!, us = cmp.userSection!; const toU = (t: number) => interpMap(cmp.path.ref, cmp.path.user, t);
  const mode = opts.mode ?? 'relative'; const assess = opts.assessments ?? assessPhrases(ref, user, cmp); const excluded = new Set(opts.excluded ?? []);
  // a claim is only made where the alignment can be trusted and the learner has not left the phrase out
  const untrusted = (t0: number, t1: number) => { const m = (t0 + t1) / 2; const a = assess.find(x => m >= x.t0 - 0.05 && m <= x.t1 + 0.05); return !!a && (a.confidence === 'low' || excluded.has(a.index)); };
  const refMed = sectionMedianHz(ref, sec.start, sec.end), userMed = sectionMedianHz(user, us.start, us.end);
  const phraseAt = (t: number) => { const i = cmp.phrases.findIndex(p => t >= p.refStart - 0.05 && t <= p.refEnd + 0.05); return i < 0 ? null : cmp.phrases[i].index; };
  const a4 = ref.config.a4Hz; const out: Insight[] = []; let n = 0;
  const add = (x: Omit<Insight, 'id' | 'phrase'>) => { if (x.kind !== 'noisy' && untrusted(x.t0, x.t1)) return; out.push({ ...x, id: `i${++n}`, phrase: phraseAt((x.t0 + x.t1) / 2) }); };

  // 1 — higher / lower: the melody's shape (register removed) or the actual pitch, as the learner chose to compare
  const devs = mode === 'absolute' ? absoluteDeviations(ref, user, cmp, opts.deviationCents ?? 120) : cmp.deviations;
  for (const d of devs) {
    const rh = median(hzIn(ref, d.refStart, d.refEnd)), uh = median(hzIn(user, d.userStart, d.userEnd));
    const up = d.direction === 'higher';
    add({ kind: up ? 'higher' : 'lower', t0: d.refStart, t1: d.refEnd, u0: d.userStart, u1: d.userEnd, weight: Math.abs(d.meanCents) / 100 * (d.refEnd - d.refStart + 0.3),
      title: up ? 'Pitch higher' : 'Pitch lower',
      ...(mode === 'absolute' ? {
        observation: `Your actual pitch was ${sizeWords(d.meanCents)} ${up ? 'higher' : 'lower'} than the reciter's here.`,
        reference: `Around ${noteName(rh, a4)} (${Math.round(rh)} Hz)`, you: `Around ${noteName(uh, a4)} (${Math.round(uh)} Hz)`,
        improvement: up ? 'If it is comfortable, let the voice settle lower here. Your own comfortable range comes first.' : 'If it is comfortable, lift the voice a little here. Never strain to reach a pitch.',
        why: WHY.absolute,
      } : {
        observation: `Compared with the reciter's melody, your voice sat ${sizeWords(d.meanCents)} ${up ? 'higher' : 'lower'} here (after matching both voices to their own natural pitch).`,
        reference: `Holds around ${noteName(rh, a4)} at this point`, you: `Around ${noteName(uh, a4)}: ${up ? 'higher' : 'lower'} within your own melody than the reciter is within theirs`,
        improvement: up ? 'Let the voice settle lower at this point, staying relaxed; listen for where the reciter lands.' : 'Lift a little at this point without pushing; listen for where the reciter rises.',
        why: WHY.relative,
      }),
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
      improvement: 'Keep one comfortable pitch with slow, even breath; relax the throat and jaw.', exercise: 'Hold “aa” for 6 seconds on a comfortable pitch, 5 times, watching your line stay flat. Then repeat this section.', why: WHY.sustained });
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
      improvement: 'Practise a smooth, controlled move between two comfortable pitches, matching the reciter\'s pace.', exercise: 'Glide slowly between the two pitches on “ng” 6 times, then replay this section at 0.75× and echo it.', why: WHY.transition });
  }

  // 4 — phrases ended early (relative to overall tempo)
  const ratios = cmp.phrases.filter(p => p.refDuration > 0.8).map(p => p.durationRatio).filter(Number.isFinite);
  const tempo = ratios.length ? median(ratios) : 1;
  for (const p of cmp.phrases) {
    if (p.refDuration < 1 || !Number.isFinite(p.durationRatio)) continue; const rel = p.durationRatio / tempo;
    if (rel < 0.75) add({ kind: 'phrase', t0: p.refStart, t1: p.refEnd, u0: p.userStart, u1: p.userEnd, weight: (1 - rel) * 2,
      title: 'Phrase length', observation: 'You finished this phrase sooner than the reciter, relative to your overall pace.',
      reference: `Phrase lasts ${p.refDuration.toFixed(1)} s`, you: `Lasted ${p.userDuration.toFixed(1)} s`,
      improvement: 'Plan the breath before this phrase and let the air out slowly so the ending stays supported.', exercise: 'Inhale for 4 counts, then exhale on “sss” for 15 counts, 4 times. Then recite this phrase on one breath at 0.75×.', why: WHY.phrase });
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
            reference: 'Clearly voiced', you: 'Sound present, but no clear pitch', improvement: 'Record somewhere quieter, a hand-span from the microphone, with fully voiced vowels.', exercise: 'Repeat this section in a quiet room and compare again.', why: WHY.noisy });
        }
        st = -1;
      }
    }
  }

  // keep the most important issues, de-duplicate overlaps of the same kind
  const issues = out.sort((a, b) => b.weight - a.weight).filter((x, i, arr) => !arr.slice(0, i).some(y => y.kind === x.kind && x.t0 < y.t1 && y.t0 < x.t1)).slice(0, 8);

  // 6 — positives: phrases followed closely (in the chosen view), without an issue inside, aligned with confidence
  const maeOf = (a: PhraseAssessment) => (mode === 'absolute' ? a.absMaeCents : a.relMaeCents);
  const goods = assess.filter(a => a.pairs >= 15 && maeOf(a) < 55 && a.confidence !== 'low' && !excluded.has(a.index) && !issues.some(x => x.t0 < a.t1 && a.t0 < x.t1 && x.kind !== 'noisy'))
    .sort((a, b) => maeOf(a) - maeOf(b)).slice(0, 3)
    .map((a): Insight => ({ id: `g${a.index}`, kind: 'match', t0: a.t0, t1: a.t1, u0: a.u0, u1: a.u1, weight: 0, phrase: a.index,
      title: 'Followed closely', observation: mode === 'absolute' ? 'Your actual pitch matched the reciter\'s closely through this phrase.' : 'Your melody followed the reciter\'s closely through this phrase: rises, falls and held notes line up.',
      reference: 'Melody of this phrase', you: `Within ${sizeWords(maeOf(a))} on average`, improvement: 'Keep this phrase as your model for how the others should feel.', exercise: 'Record the next phrase with the same calm focus.', why: WHY.match }));
  return [...issues, ...goods].sort((a, b) => a.t0 - b.t0);
}

export interface SummaryLine { kind: InsightKind; text: string; items: Insight[]; }

/** Share of the compared voice (weighted by voiced frames) in phrases that followed the reciter closely: the headline's rule, as a number. */
export interface MatchScore { pct: number; close: number; total: number; }

/**
 * How each compared phrase went, by the same rule as the headline: close = within 60¢ on average in the chosen view and
 * no issue marked in it; uncertain = the alignment cannot be trusted (see assessPhrases); left-out = the learner excluded it.
 */
export interface PhraseVerdict {
  index: number; t0: number; t1: number; verdict: 'close' | 'work' | 'na' | 'uncertain' | 'left-out';
  maeCents: number; voicedPairs: number; durationRatio: number; confidence: PhraseAssessment['confidence'] | null; reasons: string[]; cutOff: boolean;
}
export function phraseVerdicts(ins: Insight[], cmp: Comparison, opts: { mode?: CompareMode; assessments?: PhraseAssessment[]; excluded?: number[] } = {}): PhraseVerdict[] {
  const flagged = (p: { refStart: number; refEnd: number }) => ins.some(i => i.kind !== 'match' && i.kind !== 'noisy' && i.t0 < p.refEnd && p.refStart < i.t1);
  const ex = new Set(opts.excluded ?? []);
  return cmp.phrases.map(p => {
    const a = opts.assessments?.find(x => x.index === p.index) ?? null;
    const mae = a ? (opts.mode === 'absolute' ? a.absMaeCents : a.relMaeCents) : p.relMaeCents;
    const verdict: PhraseVerdict['verdict'] = ex.has(p.index) ? 'left-out' : p.voicedPairs < 15 ? 'na' : a?.confidence === 'low' ? 'uncertain' : mae < 60 && !flagged(p) ? 'close' : 'work';
    return { index: p.index, t0: p.refStart, t1: p.refEnd, maeCents: mae, voicedPairs: p.voicedPairs, durationRatio: p.durationRatio, verdict, confidence: a?.confidence ?? null, reasons: a?.reasons ?? [], cutOff: !!a?.cutOff && !ex.has(p.index) };
  });
}

export function summarize(ins: Insight[], cmp: Comparison, user: Analysis, verdicts?: PhraseVerdict[], passage?: { related: boolean; reason: string | null }): { headline: string; lines: SummaryLine[]; score: MatchScore | null; uncertain: number; leftOut: number } {
  const by = (k: InsightKind) => ins.filter(i => i.kind === k);
  const V = verdicts ?? phraseVerdicts(ins, cmp);
  const scored = V.filter(v => v.verdict === 'close' || v.verdict === 'work'); const closeSet = scored.filter(v => v.verdict === 'close'); const close = closeSet.length;
  const uncertain = V.filter(v => v.verdict === 'uncertain').length, leftOut = V.filter(v => v.verdict === 'left-out').length;
  const pairs = (l: PhraseVerdict[]) => l.reduce((a, p) => a + p.voicedPairs, 0);
  const related = passage?.related ?? true;
  const score: MatchScore | null = related && scored.length ? { pct: Math.round((100 * pairs(closeSet)) / Math.max(1, pairs(scored))), close, total: scored.length } : null;
  const cut = V.filter(v => v.verdict === 'uncertain' && v.cutOff), unaligned = uncertain - cut.length;
  const unsure = (cut.length ? ` The recording stopped before phrase ${cut.map(v => v.index + 1).join(' and ')} was finished, so ${cut.length === 1 ? 'it is' : 'they are'} not judged.` : '')
    + (unaligned ? ` ${unaligned === 1 ? 'One phrase' : `${unaligned} phrases`} could not be lined up reliably and ${unaligned === 1 ? 'is' : 'are'} not judged.` : '');
  const headline = !related ? `${passage?.reason ?? 'This take may not be the same passage.'} No feedback is given; record the same passage as the reciter to compare.`
    : scored.length === 0 ? `There was not enough clear voice in your take to compare the melody.${unsure}`
    : close === scored.length ? `Your melody followed the reciter closely in every phrase that could be compared.${unsure}`
    : close === 0 ? `Your melody took a different path from the reciter in most phrases. The markers show where to start.${unsure}`
    : `Your melody followed the reciter closely in ${close} of ${scored.length} phrases.${unsure}`;
  const lines: SummaryLine[] = [];
  if (!related) return { headline, lines, score, uncertain, leftOut };
  const L = (k: InsightKind, one: string, many: (n: number) => string) => { const it = by(k); if (it.length) lines.push({ kind: k, text: it.length === 1 ? one : many(it.length), items: it }); };
  L('match', 'Where your voice followed the reference', () => 'Where your voice followed the reference');
  L('higher', 'Where your pitch was higher', () => 'Where your pitch was higher');
  L('lower', 'Where your pitch was lower', () => 'Where your pitch was lower');
  L('transition', 'Where a transition differed', () => 'Where transitions differed');
  L('sustained', 'Where a sustained vowel was unstable', () => 'Where sustained vowels were unstable');
  L('phrase', 'Where a phrase ended early', () => 'Where phrases ended early');
  L('noisy', 'Where your recording was too noisy to evaluate', () => 'Where your recording was too noisy to evaluate');
  if (user.quality.rating === 'poor' && !by('noisy').length) lines.push({ kind: 'noisy', text: 'Your recording was noisy overall, so treat these results as rough', items: [] });
  return { headline, lines, score, uncertain, leftOut };
}

/** Everything the review screen shows for one take, in one place, for the chosen comparison. */
export function reviewTake(ref: Analysis, user: Analysis, cmp: Comparison, opts: ReviewOptions = {}) {
  const assessments = opts.assessments ?? assessPhrases(ref, user, cmp);
  const passage = passageCheck(cmp, assessments);
  const insights = passage.related ? buildInsights(ref, user, cmp, { ...opts, assessments }) : [];
  const verdicts = phraseVerdicts(insights, cmp, { mode: opts.mode, assessments, excluded: opts.excluded });
  const summary = summarize(insights, cmp, user, verdicts, passage);
  return { insights, verdicts, summary, assessments, passage, mode: opts.mode ?? 'relative' as CompareMode };
}

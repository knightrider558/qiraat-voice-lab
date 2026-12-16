// Review engine: alignment confidence, the two comparison views, unrelated passages, manual exclusion, progress,
// the recording quality assistant and import checks. Synthetic audio with known ground truth.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSignal } from '../../src/dsp/analyze';
import { DEFAULT_CONFIG } from '../../src/dsp/types';
import { compareAnalyses } from '../../src/dsp/compare';
import { reviewTake, buildInsights } from '../../src/dsp/insights';
import { assessPhrases, passageCheck } from '../../src/dsp/assess';
import { progressNotes, phraseHistory, Attempt, PhraseResult } from '../../src/dsp/progress';
import { MicMonitor, MicFrame } from '../../src/audio/quality';
import { checkMediaFile, checkDecoded } from '../../src/audio/checks';
import { melody, Seg, SOURCE, SR, addNoise, silence } from './synth';

const run = (x: Float32Array) => analyzeSignal(x, SOURCE(x.length / SR), DEFAULT_CONFIG);
const P: Seg[] = [
  [0.6, 180, 180], [0.15, 180, 200], [0.8, 200, 200], [0.2, 200, 170], [1.0, 170, 170], [0.5, 0, 0],
  [0.5, 170, 190], [0.9, 190, 190], [0.25, 190, 225], [0.7, 225, 225], [0.3, 225, 180], [0.8, 180, 180], [0.5, 0, 0],
  [0.4, 160, 160], [0.2, 160, 200], [1.1, 200, 200], [0.3, 200, 150], [0.9, 150, 150], [0.4, 0, 0]];
const ref = run(melody(P));

test('alignment confidence: a faithful take at another speed and register is aligned with confidence in every phrase', () => {
  for (const [shift, scale] of [[-4, 1.1], [3, 0.8], [0, 1.3]] as const) {
    const user = run(melody(P, shift, scale)); const c = compareAnalyses(ref, user); const A = assessPhrases(ref, user, c);
    assert.ok(A.length >= 3, `${A.length} phrases`);
    assert.ok(A.every(a => a.confidence !== 'low'), `${shift} st, ×${scale}: ${A.map(a => `${a.confidence}(${a.reasons.join('; ')})`).join(', ')}`);
    assert.ok(passageCheck(c, A).related);
  }
});

test('relative and absolute views are kept apart: another register is no fault in the melody view, and is in the pitch view', () => {
  const user = run(melody(P, -5)); const c = compareAnalyses(ref, user);
  const rel = reviewTake(ref, user, c, { mode: 'relative' }), abs = reviewTake(ref, user, c, { mode: 'absolute' });
  assert.ok(!rel.insights.some(i => i.kind === 'higher' || i.kind === 'lower'), rel.insights.map(i => i.kind).join(','));
  const lows = abs.insights.filter(i => i.kind === 'lower'); assert.ok(lows.length >= 1, abs.insights.map(i => i.kind).join(','));
  assert.match(lows[0].observation, /actual pitch/); assert.match(lows[0].why, /comfortable/);
  assert.ok(abs.assessments.every(a => !Number.isFinite(a.absMedianCents) || Math.abs(a.absMedianCents + 500) < 60), abs.assessments.map(a => Math.round(a.absMedianCents)).join(','));
  assert.equal(rel.summary.score?.pct, 100);
});

test('every insight says why it may matter', () => {
  const w = P.map(s => s.slice() as Seg); w[9] = [0.7, 255, 255];
  const user = run(melody(w)); const c = compareAnalyses(ref, user);
  for (const i of buildInsights(ref, user, c)) assert.ok(i.why.length > 20, `${i.kind}: "${i.why}"`);
});

test('a different passage is recognised as unrelated: no feedback, no score', () => {
  const other: Seg[] = [[0.3, 0, 0], [2.5, 260, 120], [0.6, 0, 0], [0.4, 300, 300], [0.4, 140, 140], [0.4, 300, 300], [0.4, 140, 140], [1.5, 0, 0], [3, 120, 280]];
  const user = run(addNoise(melody(other), 30)); const c = compareAnalyses(ref, user); const R = reviewTake(ref, user, c);
  assert.equal(R.passage.related, false, `${R.assessments.map(a => a.confidence).join(',')} r=${c.relative.correlation.toFixed(2)} mae=${c.relative.maeCents.toFixed(0)}`);
  assert.equal(R.insights.length, 0); assert.equal(R.summary.score, null); assert.match(R.summary.headline, /may not be the same passage/);
});

test('a phrase the learner leaves out is not judged and no insight is made inside it', () => {
  const w = P.map(s => s.slice() as Seg); w[9] = [0.7, 255, 255];
  const user = run(melody(w)); const c = compareAnalyses(ref, user);
  const before = reviewTake(ref, user, c); const hi = before.insights.find(i => i.kind === 'higher')!; assert.ok(hi);
  const idx = before.verdicts.find(v => v.t0 <= hi.t0 + 0.05 && v.t1 >= hi.t1 - 0.05)!.index;
  const after = reviewTake(ref, user, c, { excluded: [idx] });
  assert.equal(after.verdicts.find(v => v.index === idx)!.verdict, 'left-out');
  assert.ok(!after.insights.some(i => i.kind === 'higher' && i.t0 >= hi.t0 - 0.05 && i.t1 <= hi.t1 + 0.05));
  assert.ok((after.summary.score?.total ?? 0) < (before.summary.score?.total ?? 0));
});

const att = (at: number, i: number, mae: number, extra: Partial<PhraseResult> = {}, pct: number | null = null, key = 'all'): Attempt =>
  ({ sessionId: `s${at}`, at, sectionKey: key, pct, phrases: [{ index: i, verdict: mae < 60 ? 'close' : 'work', maeCents: mae, higher: false, lower: false, ...extra }] });

test('progress: a trend is stated only from three measured attempts that support it', () => {
  assert.deepEqual(progressNotes([att(1, 2, 90), att(2, 2, 60)]), []); // two attempts say nothing
  const better = progressNotes([att(1, 2, 95), att(2, 2, 70), att(3, 2, 45)]);
  assert.equal(better.length, 1); assert.equal(better[0].kind, 'better'); assert.match(better[0].text, /Phrase 3: .*95¢ to 45¢/);
  assert.equal(progressNotes([att(1, 2, 60), att(2, 2, 80), att(3, 2, 70)]).length, 0); // noise, not a trend
  assert.equal(progressNotes([att(1, 2, 40), att(2, 2, 55), att(3, 2, 80)])[0].kind, 'worse');
  // unmeasured attempts (uncertain alignment) do not count
  const unc: Attempt = { ...att(2, 2, 10), phrases: [{ index: 2, verdict: 'uncertain', maeCents: 10, higher: false, lower: false }] };
  assert.equal(phraseHistory([att(1, 2, 95), unc, att(3, 2, 45)], 2).length, 2);
});

test('progress: recurring direction and overall share only across comparable takes', () => {
  const low = [1, 2, 3, 4].map(k => att(k, 0, 120, { lower: k !== 2 }));
  const n = progressNotes(low); assert.ok(n.some(x => x.kind === 'pattern' && /3 of your last 4 attempts .* lower/.test(x.text)), n.map(x => x.text).join(' | '));
  const mixed = [att(1, 0, 50, {}, 40, 'a'), att(2, 0, 50, {}, 55, 'b'), att(3, 0, 50, {}, 70, 'a')];
  assert.ok(!progressNotes(mixed).some(x => x.kind === 'overall')); // different passages are not compared
  const same = [att(1, 0, 50, {}, 40, 'a'), att(2, 0, 50, {}, 55, 'a'), att(3, 0, 50, {}, 70, 'a')];
  assert.ok(progressNotes(same).some(x => x.kind === 'overall' && /40% to 70%/.test(x.text)));
});

const frames = (t0: number, sec: number, db: number, voiced: boolean): MicFrame[] => Array.from({ length: Math.round(sec * 100) }, (_, k) => ({ t: t0 + k / 100, hz: voiced ? 180 : NaN, rmsDb: db }));
test('recording assistant: silence, low level, clipping, noise and a lost microphone are reported; a good level is not', () => {
  const good = new MicMonitor(); good.push(frames(0, 4, -24, true), 0.5, -62); assert.deepEqual(good.issues(), []);
  const silent = new MicMonitor(); silent.push(frames(0, 3, -90, false), 0.0001, -90); assert.deepEqual(silent.issues().map(i => i.kind), ['silent']);
  const low = new MicMonitor(); low.push(frames(0, 4, -52, true), 0.02, -75); assert.deepEqual(low.issues().map(i => i.kind), ['low']);
  const clip = new MicMonitor(); for (let k = 0; k < 4; k++) clip.push(frames(k * 0.3, 0.3, -12, true), 1, -60); assert.ok(clip.issues().some(i => i.kind === 'clipping'));
  const noisy = new MicMonitor(); noisy.push(frames(0, 4, -32, true), 0.3, -40); assert.ok(noisy.issues().some(i => i.kind === 'noisy'));
  const gone = new MicMonitor(); gone.push(frames(0, 2, -24, true), 0.4, -62); gone.event('disconnected'); assert.equal(gone.issues()[0].kind, 'disconnected');
  gone.event('resumed'); assert.ok(!gone.issues().some(i => i.kind === 'disconnected'));
});

test('import checks: type, size, length and silence', () => {
  assert.equal(checkMediaFile({ name: 'a.mp3', type: 'audio/mpeg', size: 1000 }), null);
  assert.equal(checkMediaFile({ name: 'clip.mov', type: '', size: 1000 }), null);
  assert.match(checkMediaFile({ name: 'notes.pdf', type: 'application/pdf', size: 1000 })!, /does not look like an audio or video file/);
  assert.match(checkMediaFile({ name: 'big.mp4', type: 'video/mp4', size: 2 * 1024 ** 3 })!, /up to 1 GB/);
  assert.match(checkMediaFile({ name: 'a.wav', type: 'audio/wav', size: 0 })!, /empty/);
  assert.match(checkDecoded(silence(2), 2)!, /silent/);
  assert.match(checkDecoded(new Float32Array(100).fill(0.2), 0.2)!, /too short/);
  assert.match(checkDecoded(new Float32Array(10).fill(0.2), 3700)!, /60 minutes/);
  assert.equal(checkDecoded(melody([[1, 200, 200]]), 1), null);
});

test('a take that stops inside the last phrase says so, and that phrase is not judged', () => {
  const full = melody(P, 2, 1.1); const last = P.slice(0, 13).reduce((a, s) => a + s[0], 0) * 1.1; // the last phrase starts here
  const user = run(full.subarray(0, Math.round((last + 0.5) * SR))); const c = compareAnalyses(ref, user); const R = reviewTake(ref, user, c);
  const lastV = R.verdicts[R.verdicts.length - 1];
  assert.equal(lastV.verdict, 'uncertain'); assert.ok(lastV.cutOff); assert.match(lastV.reasons[0], /stopped before this phrase was finished/);
  assert.match(R.summary.headline, new RegExp(`stopped before phrase ${lastV.index + 1} was finished`));
  assert.ok(R.verdicts.slice(0, -1).every(v => v.verdict === 'close'), R.verdicts.map(v => v.verdict).join(','));
});

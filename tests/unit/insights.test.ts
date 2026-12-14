import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSignal } from '../../src/dsp/analyze';
import { DEFAULT_CONFIG } from '../../src/dsp/types';
import { compareAnalyses } from '../../src/dsp/compare';
import { buildInsights, summarize } from '../../src/dsp/insights';
import { buildRefTrack, buildUserReviewTrack } from '../../src/dsp/track';
import { melody, Seg, SOURCE, SR, addNoise } from './synth';

const run = (x: Float32Array) => analyzeSignal(x, SOURCE(x.length / SR), DEFAULT_CONFIG);
const P: Seg[] = [
  [0.6, 180, 180], [0.15, 180, 200], [0.8, 200, 200], [0.2, 200, 170], [1.0, 170, 170], [0.5, 0, 0],
  [0.5, 170, 190], [0.9, 190, 190], [0.25, 190, 225], [0.7, 225, 225], [0.3, 225, 180], [0.8, 180, 180], [0.5, 0, 0],
  [0.4, 160, 160], [0.2, 160, 200], [1.1, 200, 200], [0.3, 200, 150], [0.9, 150, 150], [0.4, 0, 0]];
const ref = run(melody(P));

test('faithful imitation in another register: only positive markers', () => {
  const user = run(melody(P, -4, 1.1)); const c = compareAnalyses(ref, user); const ins = buildInsights(ref, user, c);
  assert.ok(ins.every(i => i.kind === 'match'), ins.map(i => i.kind).join(','));
  assert.ok(ins.length >= 1);
  assert.match(summarize(ins, c, user).headline, /closely/);
});

test('sharp held note → "higher" marker located on that note', () => {
  const w = P.map(s => s.slice() as Seg); w[9] = [0.7, 255, 255];
  const user = run(melody(w)); const c = compareAnalyses(ref, user); const ins = buildInsights(ref, user, c);
  const hi = ins.find(i => i.kind === 'higher'); assert.ok(hi, ins.map(i => i.kind).join(','));
  const t = P.slice(0, 9).reduce((a, s) => a + s[0], 0); assert.ok(hi!.t0 < t + 0.7 && hi!.t1 > t, `${hi!.t0}-${hi!.t1} vs ${t}`);
  for (const k of ['title', 'observation', 'reference', 'you', 'improvement', 'exercise'] as const) assert.ok(hi![k].length > 3);
});

test('wavering held vowel → "sustained" marker', () => {
  const w = P.map(s => s.slice() as Seg); w[15] = [1.1, 200, 200, 80];
  const user = run(addNoise(melody(w), 35)); const c = compareAnalyses(ref, user); const ins = buildInsights(ref, user, c);
  const s = ins.find(i => i.kind === 'sustained'); assert.ok(s, ins.map(i => i.kind).join(','));
  const t = P.slice(0, 15).reduce((a, x) => a + x[0], 0); assert.ok(s!.t0 < t + 1.1 && s!.t1 > t);
});

test('abrupt glide → "transition" marker', () => {
  const w = P.map(s => s.slice() as Seg); w[16] = [0.02, 200, 150]; w[17] = [1.18, 150, 150];
  const user = run(melody(w)); const c = compareAnalyses(ref, user); const ins = buildInsights(ref, user, c);
  const tr = ins.find(i => i.kind === 'transition'); assert.ok(tr, ins.map(i => i.kind).join(','));
  assert.match(tr!.observation, /abrupt/);
});

test('display tracks: gaps preserved, user re-timed onto reference timeline', () => {
  const t = buildRefTrack(ref); const gapFrame = Math.round(3.0 / t.hop);
  assert.ok(Number.isNaN(t.semis[gapFrame])); assert.equal(t.voiced[gapFrame], 0);
  assert.ok(t.range[1] - t.range[0] >= 9);
  const user = run(melody(P, 3, 1.3)); const c = compareAnalyses(ref, user);
  const u = buildUserReviewTrack(user, c, t.medianHz, 'shape');
  assert.ok(Math.abs(u.times[u.times.length - 1] - ref.source.durationSec) < 0.6, `${u.times[u.times.length - 1]}`);
  const e = buildUserReviewTrack(user, c, t.medianHz, 'exact'); const k = u.semis.findIndex(Number.isFinite);
  assert.ok(Math.abs(e.semis[k] - u.semis[k] - 3) < 0.5);
});

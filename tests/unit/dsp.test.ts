import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Yin } from '../../src/dsp/yin';
import { analyzeSignal, trackPitchRaw, cleanPitch, detectActivity, rmsContour, rescueGlides, fixSubharmonicIslands, splitAtBreaks } from '../../src/dsp/analyze';
import { DEFAULT_CONFIG, Analysis } from '../../src/dsp/types';
import { describeHz, detectVibrato } from '../../src/dsp/notes';
import { compareAnalyses, interpMap } from '../../src/dsp/compare';
import { coach } from '../../src/dsp/coach';
import { dtwFull, dtwMultiscale } from '../../src/dsp/dtw';
import { OnlineAligner, LivePitchTracker, buildRefTrack, StreamResampler } from '../../src/dsp/live';
import { toJSONSafe, fromJSONSafe } from '../../src/dsp/serialize';
import { finiteValues, median } from '../../src/dsp/stats';
import { pitchLevels, pitchProfile, noteBlocks, noteOffset } from '../../src/dsp/track';
import { SR, sine, voice, addNoise, concat, silence, melody, Seg, SOURCE } from './synth';

const cents = (a: number, b: number) => 1200 * Math.log2(a / b);
const cfg = DEFAULT_CONFIG;
const run = (x: Float32Array) => analyzeSignal(x, SOURCE(x.length / SR), cfg);

const PHRASE: Seg[] = [
  [0.6, 180, 180], [0.15, 180, 200], [0.8, 200, 200], [0.2, 200, 170], [1.0, 170, 170, 30], [0.5, 0, 0],
  [0.5, 170, 190], [0.9, 190, 190], [0.25, 190, 225], [0.7, 225, 225], [0.3, 225, 180], [0.8, 180, 180], [0.5, 0, 0],
  [0.4, 160, 160], [0.2, 160, 200], [1.1, 200, 200, 25], [0.3, 200, 150], [0.9, 150, 150], [0.4, 0, 0],
];

test('YIN: pure sines within 2 cents across the range', () => {
  for (const hz of [65, 98, 110, 146.83, 220, 261.63, 440, 659.25, 880]) {
    const x = sine(hz, 0.3); const y = new Yin(SR, 512, 60, 900, 0.15);
    const r = y.estimate(x, 1000);
    assert.ok(Math.abs(cents(r.f0, hz)) < (hz > 600 ? 3 : 2), `${hz} Hz -> ${r.f0}`);
    assert.ok(r.aperiodicity < 0.05);
  }
});

test('YIN: harmonic-rich voice with weak fundamental is not reported an octave up', () => {
  const x = voice(0.5, () => 150, () => 0.5, [0.15, 1, 0.7, 0.5, 0.3]);
  const raw = trackPitchRaw(x, cfg, null);
  const f = median(finiteValues(raw.f0));
  assert.ok(Math.abs(cents(f, 150)) < 10, `got ${f}`);
});

test('pitch tracking: no octave jumps where a harmonic or a sub-harmonic briefly dominates', () => {
  // 2 s at 140→150 Hz. 0.6–0.9 s: fundamental almost gone, 2nd harmonic strongest (plain YIN jumps an octave up).
  // 1.3–1.45 s: a sub-harmonic at f0/2 (plain YIN drops an octave; the true period still fits). The tracker must stay on the fundamental.
  const dur = 2, truth = (t: number) => 140 * Math.pow(150 / 140, t / dur);
  const x = new Float32Array(Math.round(dur * SR)); let ph = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / SR; ph += (2 * Math.PI * truth(t)) / SR;
    const h = t > 0.6 && t < 0.9 ? [0.06, 1, 0.08, 0.5] : [1, 0.6, 0.4, 0.25];
    let v = 0; for (let k = 0; k < h.length; k++) v += h[k] * Math.sin((k + 1) * ph);
    if (t > 1.3 && t < 1.45) v += 0.5 * Math.sin(ph / 2);
    x[i] = 0.25 * v;
  }
  const yin = new Yin(SR, 512, 60, 900, 0.15); let plainErrors = 0;
  for (let f = 5; f < dur * 100 - 5; f++) { const r = yin.estimate(x, f * 160 - 384); if (Math.abs(cents(r.f0, truth(f / 100))) > 600) plainErrors++; }
  assert.ok(plainErrors >= 20, `the bait must fool plain YIN (fooled on ${plainErrors} frames)`);
  const res = run(x); let voiced = 0, wrong = 0;
  res.frames.f0.forEach((f, i) => { if (!Number.isFinite(f)) return; voiced++; if (Math.abs(cents(f, truth(i * res.frames.hopSec))) > 100) wrong++; });
  assert.equal(wrong, 0, `${wrong} of ${voiced} voiced frames off the fundamental`);
  assert.ok(voiced > 0.8 * dur * 100, `only ${voiced} voiced frames`);
});

test('pitch tracking: a quick, light high flick is drawn high; a real low note stays low', () => {
  // A full voice at 233 Hz with an 80 ms flick up to 410→380 Hz sung almost as a pure tone (head voice: one strong
  // harmonic), and a real low note at 160 Hz. On the flick, twice its period fits as well as the period itself, so the
  // tracker used to draw it an octave low (~200 Hz, close to the voice around it). The harmonics settle it: a real
  // 200 Hz tone would have energy at 200 and 600 Hz.
  const parts: [number, (t: number) => number, number[]][] = [
    [0.6, () => 233, [1, 0.6, 0.4, 0.25, 0.15]], [0.08, t => 410 - 30 * (t / 0.08), [1, 0.04]], [0.62, () => 233, [1, 0.6, 0.4, 0.25, 0.15]],
    [0.3, () => 160, [1, 0.7, 0.45, 0.3, 0.2]], [0.4, () => 233, [1, 0.6, 0.4, 0.25, 0.15]],
  ];
  const dur = parts.reduce((a, p) => a + p[0], 0), x = new Float32Array(Math.round(dur * SR)); let ph = 0;
  const at = (t: number) => { let s = 0; for (const p of parts) { if (t < s + p[0]) return { hz: p[1](t - s), h: p[2], s, e: s + p[0] }; s += p[0]; } return null; };
  for (let i = 0; i < x.length; i++) { const p = at(i / SR)!; ph += (2 * Math.PI * p.hz) / SR; let v = 0; p.h.forEach((a, k) => (v += a * Math.sin((k + 1) * ph))); x[i] = 0.25 * v; }
  const res = run(x), hop = res.frames.hopSec; let flick = 0, low = 0, wrong = 0;
  res.frames.f0.forEach((f, i) => {
    const t = i * hop, p = at(t); if (!p || !Number.isFinite(f) || t - p.s < 0.02 || p.e - t < 0.02) return; // skip the joins
    if (Math.abs(cents(f, p.hz)) > 100) wrong++; else if (p.hz > 300) flick++; else if (p.hz < 200) low++;
  });
  assert.equal(wrong, 0, `${wrong} frames off the sung pitch`);
  assert.ok(flick >= 3, `the flick is drawn high on only ${flick} frames`);
  assert.ok(low >= 20, `the low note is drawn low on only ${low} frames`);
});

test('pitch contour: exponential glide tracked within 15 cents', () => {
  const dur = 1.2, a = 200, b = 300;
  const truth = (t: number) => a * Math.pow(b / a, t / dur);
  const x = voice(dur, truth);
  const res = run(x); const hop = res.frames.hopSec; const errs: number[] = [];
  for (let i = 0; i < res.frames.f0.length; i++) {
    const t = i * hop; if (t < 0.1 || t > dur - 0.1) continue;
    if (Number.isFinite(res.frames.f0[i])) errs.push(Math.abs(cents(res.frames.f0[i], truth(t))));
  }
  assert.ok(errs.length > 80, 'mostly voiced');
  assert.ok(median(errs) < 8 && Math.max(...errs) < 25, `median ${median(errs)} max ${Math.max(...errs)}`);
});

test('note estimation', () => {
  assert.equal(describeHz(440).label, 'A4'); assert.equal(describeHz(440).cents, 0);
  assert.equal(describeHz(445).cents, 20);
  assert.equal(describeHz(261.63).label, 'C4');
  assert.equal(describeHz(110).label, 'A2');
  assert.equal(describeHz(466.16).label, 'A♯4');
  const r = run(concat(sine(220, 1), silence(0.3), sine(330, 1)));
  const names = r.notes.map(n => n.name + n.octave);
  assert.ok(names.includes('A3') && names.includes('E4'), names.join(','));
  const e4 = r.notes.find(n => n.name === 'E' && n.octave === 4)!;
  assert.ok(Math.abs(e4.cents - 2) <= 3, `E4 cents ${e4.cents}`); // 330 Hz = E4 + 1.96 ¢
  assert.ok(Math.abs(e4.end - e4.start - 1) < 0.15);
});

test('no pitch is manufactured on silence or white noise', () => {
  const r = run(concat(silence(1), addNoise(silence(2).map(() => 0.0001), -20)));
  assert.equal(r.pitch.voicedFrames, 0);
  const noise = new Float32Array(SR * 2); let s = 3; for (let i = 0; i < noise.length; i++) noise[i] = (((s = (s * 16807) % 2147483647) / 2147483647) - 0.5) * 0.3;
  const rn = run(noise);
  assert.ok(rn.pitch.voicedFrames / rn.frames.f0.length < 0.03, `voiced ${rn.pitch.voicedFrames}`);
  assert.equal(rn.notes.length, 0);
});

test('noisy voice (20 dB SNR) still tracked accurately', () => {
  const x = addNoise(voice(2, () => 196), 20); const r = run(x);
  assert.ok(Math.abs(cents(r.pitch.median, 196)) < 5); assert.ok(r.quality.voicedPct > 70);
});

test('silence detection and phrase segmentation', () => {
  const x = concat(silence(0.5), sine(200, 1), silence(0.6), sine(250, 1.2), silence(1.8), sine(300, 0.8), silence(0.4));
  const r = run(x);
  assert.equal(r.phrases.length, 3);
  assert.ok(Math.abs(r.phrases[0].start - 0.5) < 0.06 && Math.abs(r.phrases[0].duration - 1) < 0.1);
  assert.equal(r.pauses.length, 2);
  assert.ok(Math.abs(r.pauses[0].duration - 0.6) < 0.1); assert.equal(r.pauses[0].kind, 'breath');
  assert.equal(r.pauses[1].kind, 'section');
  assert.ok(r.quality.silencePct > 30);
});

test('vibrato detection: 5.5 Hz, ±40 cents', () => {
  const hop = 0.01; const c: number[] = []; for (let i = 0; i < 150; i++) c.push(40 * Math.sin(2 * Math.PI * 5.5 * i * hop));
  const v = detectVibrato(c, hop)!; assert.ok(v); assert.ok(Math.abs(v.rateHz - 5.5) < 0.5); assert.ok(Math.abs(v.extentCents - 40) < 8);
  assert.equal(detectVibrato(c.map(() => 0), hop), null);
});

test('clipping detection', () => {
  const x = sine(200, 1, 3).map(v => Math.max(-1, Math.min(1, v)));
  const r = run(x); assert.ok(r.quality.clippingPct > 1);
  assert.equal(run(sine(200, 1, 0.5)).quality.clippingPct, 0);
});

test('DTW: full and multiscale recover a known warp', () => {
  const a = Array.from({ length: 300 }, (_, i) => Math.sin(i / 15));
  const b = Array.from({ length: 450 }, (_, j) => Math.sin(j / 1.5 / 15));
  const p = dtwFull(a.length, b.length, (i, j) => Math.abs(a[i] - b[j]));
  for (let k = 0; k < p.i.length; k += 25) assert.ok(Math.abs(p.j[k] - 1.5 * p.i[k]) < 12);
  const A = Array.from({ length: 3000 }, (_, i) => Math.sin(i / 40));
  const B = Array.from({ length: 3600 }, (_, j) => Math.sin(j / 1.2 / 40));
  const q = dtwMultiscale(A.length, B.length, f => (i, j) => Math.abs(A[Math.min(A.length - 1, i * f)] - B[Math.min(B.length - 1, j * f)]));
  let maxErr = 0; for (let k = 0; k < q.i.length; k += 50) maxErr = Math.max(maxErr, Math.abs(q.j[k] - 1.2 * q.i[k]));
  assert.ok(maxErr < 25, `maxErr ${maxErr}`);
});

test('comparison: transposed + slower imitation is relatively similar, register offset detected', () => {
  const ref = run(melody(PHRASE)); const user = run(melody(PHRASE, 4, 1.25));
  const c = compareAnalyses(ref, user);
  assert.ok(Math.abs(c.registerOffsetSemis - 4) < 0.3, `offset ${c.registerOffsetSemis}`);
  assert.ok(c.relative.maeCents < 30, `rel mae ${c.relative.maeCents}`);
  assert.ok(c.relative.correlation > 0.95, `r ${c.relative.correlation}`);
  assert.ok(Math.abs(c.absolute.medianOffsetCents - 400) < 30);
  assert.equal(c.deviations.length, 0);
  // path maps ref time to ~1.25x user time
  const tr = 6.0, tu = interpMap(c.path.ref, c.path.user, tr);
  assert.ok(Math.abs(tu - 1.25 * tr) < 0.35, `ref ${tr} -> user ${tu}`);
  assert.equal(c.phrases.length, 3);
  for (const p of c.phrases) assert.ok(Math.abs(p.durationRatio - 1.25) < 0.15, `ratio ${p.durationRatio}`);
});

test('comparison: a wrong section is flagged as a deviation in the right place and direction', () => {
  const ref = run(melody(PHRASE));
  const wrong = PHRASE.map(s => s.slice() as Seg); wrong[7] = [0.9, 240, 240]; // phrase 2 held note +4 semitones
  const user = run(melody(wrong));
  const c = compareAnalyses(ref, user);
  assert.ok(c.deviations.length >= 1, 'deviation found');
  const d = c.deviations.sort((a, b) => (b.refEnd - b.refStart) - (a.refEnd - a.refStart))[0];
  const segStart = PHRASE.slice(0, 7).reduce((a, s) => a + s[0], 0);
  assert.ok(d.refStart < segStart + 0.9 && d.refEnd > segStart, `region ${d.refStart}-${d.refEnd} vs ${segStart}`);
  assert.equal(d.direction, 'higher');
  assert.ok(c.weakest.includes(1));
  const rec = coach(ref, user, c);
  assert.ok(rec.recommendations.some(r => r.category === 'Pitch control'));
  for (const r of rec.recommendations) for (const k of ['detected', 'where', 'why', 'how', 'exercise', 'target'] as const) assert.ok(r[k].length > 0);
});

test('coach: unstable sustained vowels are reported', () => {
  const ref = run(melody(PHRASE));
  const shaky = PHRASE.map(s => (s[1] && s[0] >= 0.7 ? [s[0], s[1], s[2], 70] : s) as Seg);
  const user = run(addNoise(melody(shaky), 30));
  const c = compareAnalyses(ref, user); const r = coach(ref, user, c);
  assert.ok(r.recommendations.some(x => x.category === 'Pitch stability'), r.recommendations.map(x => x.category).join(','));
});

test('live tracker + online aligner follow a slower performance', () => {
  const refA = run(melody(PHRASE)); const track = buildRefTrack(refA, 0, refA.source.durationSec);
  const user = melody(PHRASE, -3, 1.15);
  // simulate 48 kHz microphone stream
  const up = melody(PHRASE, -3, 1.15, 48000);
  const rs = new StreamResampler(48000, 16000); const lt = new LivePitchTracker(); const al = new OnlineAligner(track);
  let last: any = null; const pts: any[] = [];
  for (let i = 0; i < up.length; i += 2048) { const fr = lt.push(rs.process(up.subarray(i, i + 2048))); const p = al.push(fr); pts.push(...p); if (p.length) last = p[p.length - 1]; }
  assert.ok(last); const dur = refA.source.durationSec;
  assert.ok(Math.abs(last.refT - dur) < 0.8, `ended at ${last.refT} / ${dur}`);
  const mid = pts.find(p => p.userT >= 1.15 * 5.0)!; assert.ok(Math.abs(mid.refT - 5.0) < 0.6, `mid ${mid.refT}`);
  const voiced = pts.filter(p => Number.isFinite(p.userHz)); assert.ok(voiced.length > pts.length * 0.5);
  const rel = pts.slice(Math.floor(pts.length * 0.3)).map(p => p.relCents).filter(Number.isFinite).map(Math.abs);
  assert.ok(median(rel) < 60, `live rel median ${median(rel)}`);
  assert.ok(user.length > 0);
});

test('JSON export/import round-trip preserves contour and NaN gaps', () => {
  const a = run(concat(sine(220, 0.5), silence(0.3), sine(330, 0.5)));
  const json = JSON.stringify(toJSONSafe(a, { dropSpectrogram: true }));
  const b = fromJSONSafe<Analysis>(JSON.parse(json));
  assert.equal(b.spectrogram, null); assert.ok(b.frames.f0 instanceof Float32Array);
  assert.equal(b.frames.f0.length, a.frames.f0.length);
  for (let i = 0; i < a.frames.f0.length; i++) {
    if (Number.isFinite(a.frames.f0[i])) assert.ok(Math.abs(b.frames.f0[i] - a.frames.f0[i]) < 0.01); else assert.ok(Number.isNaN(b.frames.f0[i]));
  }
  assert.equal(b.notes.length, a.notes.length); assert.equal(b.sustained[0].vibrato, null);
  const c = compareAnalyses(b, b); assert.ok(c.relative.maeCents < 1);
});

test('performance: 3-minute recording analyses in reasonable time', () => {
  const segs: Seg[] = []; for (let k = 0; k < 15; k++) segs.push(...PHRASE);
  const x = melody(segs); const t0 = Date.now(); const r = run(x); const ms = Date.now() - t0;
  console.log(`  ${(x.length / SR).toFixed(0)} s of audio analysed in ${ms} ms`);
  assert.ok(ms < 60000); assert.ok(r.phrases.length >= 40);
  const t1 = Date.now(); const c = compareAnalyses(r, run(melody(segs, 2, 1.1))); console.log(`  comparison (multiscale DTW) in ${Date.now() - t1} ms incl. 2nd analysis`);
  assert.ok(c.relative.maeCents < 40);
});

test('VAD on rms contour is adaptive to level', () => {
  const x = concat(silence(0.5), sine(200, 1, 0.02), silence(0.5));
  const v = detectActivity(rmsContour(x, SR, 0.01), 0.01); let on = 0; for (const a of v.active) on += a;
  assert.ok(Math.abs(on * 0.01 - 1) < 0.15);
  const raw = trackPitchRaw(x, cfg, v.active); const f = cleanPitch(raw, v.active, cfg);
  assert.ok(Math.abs(cents(median(finiteValues(f)), 200)) < 3);
});

test('pitch levels: held-note peaks found off the semitone grid, home = most-held level', () => {
  // held notes at 150 Hz, 200 Hz (longest) and a three-quarter tone above 200 Hz (150 cents, not a semitone step), glides between
  const hop = 0.01; const f0: number[] = []; const sustained: { start: number; end: number }[] = [];
  const hold = (hz: number, sec: number) => { const s = f0.length * hop; for (let i = 0; i < sec / hop; i++) f0.push(hz * (1 + 0.002 * Math.sin(i))); sustained.push({ start: s, end: f0.length * hop }); };
  const glide = (a: number, b: number) => { for (let i = 0; i < 12; i++) f0.push(a * (b / a) ** (i / 12)); };
  const neutral = 200 * 2 ** (150 / 1200);
  hold(200, 1.6); glide(200, 150); hold(150, 0.8); glide(150, neutral); hold(neutral, 0.7); glide(neutral, 200); hold(200, 0.9);
  const lv = pitchLevels({ frames: { f0: Float32Array.from(f0), hopSec: hop } as any, sustained: sustained as any }, 190);
  assert.equal(lv.length, 3, JSON.stringify(lv.map(l => l.hz.toFixed(1))));
  for (const [l, want] of lv.map((l, i) => [l, [150, 200, neutral][i]] as const)) assert.ok(Math.abs(1200 * Math.log2(l.hz / want)) < 15, `${l.hz.toFixed(1)} vs ${want.toFixed(1)}`);
  assert.ok(lv[1].home && !lv[0].home && !lv[2].home);
  const prof = pitchProfile(Float32Array.from(f0.map(f => 12 * Math.log2(f / 190))), -6, 6);
  assert.equal(Math.max(...prof), 1);
});

test('voicing hysteresis: a fast glide that dips under the voicing threshold is kept; noise, octave jumps and long gaps are not', () => {
  const cfg = { ...DEFAULT_CONFIG };
  const mk = (hz: number[], ap: number[]) => ({ f0: Float32Array.from(hz), ap: Float32Array.from(ap) }) as any;
  const pass = (raw: any) => { const f = Float32Array.from(raw.f0 as Float32Array, (v: number, i: number) => (raw.ap[i] <= cfg.maxAperiodicity ? v : NaN)); const k = rescueGlides(f, raw, null, cfg); return { f, k }; };
  // 186 → 207 → 154 Hz in 0.1 s; the middle frames measured but with aperiodicity 0.38–0.46
  const glide = [186, 186, 186, 194, 202, 207, 200, 190, 175, 160, 154, 154, 154];
  const apG = [0.1, 0.1, 0.2, 0.4, 0.46, 0.32, 0.38, 0.42, 0.44, 0.39, 0.2, 0.1, 0.1];
  const g = pass(mk(glide, apG)); assert.equal(g.k, 6); // two short gaps: frames 3–4 and 6–9
  assert.ok(Array.from(g.f).every(Number.isFinite));
  // one frame of the second gap is an octave off → that gap stays a gap (only the clean first gap, 2 frames, is restored)
  const oct = glide.slice(); oct[7] = 380; const o = pass(mk(oct, apG)); assert.equal(o.k, 2); assert.ok(Number.isNaN(o.f[7]) && Number.isNaN(o.f[8]));
  // one frame of the second gap is noise-like (aperiodicity 0.8) → that gap stays a gap
  const noisy = apG.slice(); noisy[8] = 0.8; const nz = pass(mk(glide, noisy)); assert.equal(nz.k, 2); assert.ok(Number.isNaN(nz.f[8]));
  // a 200 ms gap is a real break → left alone
  const long = [180, ...Array(20).fill(181), 182]; const apL = [0.1, ...Array(20).fill(0.45), 0.1]; assert.equal(pass(mk(long, apL)).k, 0);
});

test('note blocks: steady notes found, slides between them are not notes; per-note offset of a sung take', () => {
  const hop = 0.01; const f0: number[] = [];
  for (let i = 0; i < 50; i++) f0.push(200 * 2 ** (0.1 * Math.sin(i / 3) / 12));  // 0.5 s at 200 Hz with a little wobble
  for (let i = 0; i < 30; i++) f0.push(200 * 2 ** ((7 * i) / 30 / 12));            // 0.3 s slide up a fifth
  for (let i = 0; i < 40; i++) f0.push(200 * 2 ** (7 / 12));                       // 0.4 s at 299.7 Hz
  for (let i = 0; i < 20; i++) f0.push(NaN);                                         // pause
  for (let i = 0; i < 8; i++) f0.push(250);                                          // 80 ms: too short to be a note
  const notes = noteBlocks(Float32Array.from(f0), hop, 200);
  assert.equal(notes.length, 2, JSON.stringify(notes));
  assert.ok(Math.abs(notes[0].semis) < 0.1 && Math.abs(notes[1].semis - 7) < 0.15);
  assert.ok(notes[0].end <= 0.56 && notes[1].start >= 0.72, 'the slide is left out of both notes');
  // a take: on pitch for the first note, 1 semitone high on the second, silent on a third
  const times: number[] = [], semis: number[] = [];
  for (let i = 0; i < 140; i++) { const t = i * hop; times.push(t); semis.push(t < 0.5 ? 0.1 : t >= 0.8 && t < 1.2 ? 8 : NaN); }
  assert.ok(Math.abs(noteOffset(notes[0], times, semis)! - 0.1) < 0.12);
  assert.ok(Math.abs(noteOffset(notes[1], times, semis)! - 1) < 0.15);
  assert.equal(noteOffset({ start: 1.25, end: 1.35, semis: 0 }, times, semis), null);
});

test('sub-harmonic islands: a short stretch at half or a third of the surrounding voice is put back; a low passage in low context is not', () => {
  const hop = 0.01; const mk = (parts: [number, number][]) => { const f: number[] = []; for (const [hz, n] of parts) for (let i = 0; i < n; i++) f.push(hz); return Float32Array.from(f); };
  // 311 Hz, pause, 0.4 s read at 104 Hz (a third), pause, 311 Hz
  let f = mk([[311, 150], [NaN, 20], [103.7, 40], [NaN, 20], [311, 150]]);
  assert.equal(fixSubharmonicIslands(f, hop), 1); assert.ok(Math.abs(f[190] - 311.1) < 0.5, String(f[190]));
  // 262 Hz around a 0.5 s island at 131 Hz (an octave below)
  f = mk([[262, 120], [NaN, 30], [131, 50], [NaN, 30], [270, 120]]);
  assert.equal(fixSubharmonicIslands(f, hop), 1); assert.ok(Math.abs(f[175] - 262) < 0.5);
  // a genuinely low passage: the voice around it is low too
  f = mk([[146, 100], [NaN, 30], [131, 50], [NaN, 30], [130, 100]]);
  assert.equal(fixSubharmonicIslands(f, hop), 0); assert.equal(f[175], 131);
  // a long low stretch (> 1 s) is not an island
  f = mk([[262, 120], [NaN, 30], [131, 150], [NaN, 30], [262, 120]]);
  assert.equal(fixSubharmonicIslands(f, hop), 0);
});

test('phrase breaks: a breath with no silence ends a phrase; a long phrase is split only at real breaks', () => {
  const hop = 0.01, n = 1400; const f0 = new Float32Array(n).fill(200), db = new Float32Array(n).fill(-20);
  const gap = (a: number, b: number, level: number) => { for (let i = a; i < b; i++) { f0[i] = NaN; db[i] = level; } };
  gap(300, 335, -30);  // 0.35 s breath, 10 dB quieter: always a boundary
  gap(700, 720, -21);  // 0.2 s pitch break at voice level: only used to split a phrase longer than 8 s
  gap(1000, 1008, -35); // 0.08 s: too short to be a break
  const short = splitAtBreaks([[0, 600]], f0, db, hop).map(([a, b]) => [a, b]);
  assert.deepEqual(short, [[0, 300], [335, 600]]);
  const long = splitAtBreaks([[0, n]], f0, db, hop);
  assert.deepEqual(long, [[0, 300], [335, 700], [720, n]]);
  // nothing is cut in a continuous voice
  assert.deepEqual(splitAtBreaks([[0, 1200]], new Float32Array(1200).fill(180), new Float32Array(1200).fill(-20), hop), [[0, 1200]]);
});

test('recording quality: a recitation with no pauses is rated by how clearly its pitch reads, and noise still rates low', () => {
  const q = (x: Float32Array) => analyzeSignal(x, SOURCE(x.length / SR), DEFAULT_CONFIG).quality;
  const cont = melody([[2, 180, 220], [2, 220, 170], [2, 170, 200]]); // continuous voice: no quiet moments at all
  const a = q(addNoise(cont, 40)); assert.equal(a.backgroundMeasured, false); assert.equal(a.rating, 'good', `${a.rating} clarity ${a.pitchClarity}`);
  const b = q(addNoise(cont, 0)); assert.notEqual(b.rating, 'good', `${b.rating} clarity ${b.pitchClarity}`); // buried in noise
  const paused = melody([[1.5, 180, 180], [0.8, 0, 0], [1.5, 200, 200], [0.8, 0, 0], [1.5, 170, 170]]);
  const c = q(addNoise(paused, 40)); assert.equal(c.backgroundMeasured, true); assert.equal(c.rating, 'good');
  const d = q(addNoise(paused, 8)); assert.equal(d.backgroundMeasured, true); assert.equal(d.rating, 'poor', `snr ${d.snrDb}`);
});

test('clear high notes are not read as 1/5, 1/7 … 1/14 of their pitch (the Settings self-test notes, up to 880 Hz)', () => {
  // a high voice with few overtones fits every multiple of its period almost equally well; the tracker must keep the shortest
  const tone = (hz: number, harm: number[]) => { const x = new Float32Array(SR); let ph = 0; for (let i = 0; i < SR; i++) { ph += 2 * Math.PI * hz / SR; let v = 0; harm.forEach((a, k) => v += a * Math.sin((k + 1) * ph)); x[i] = 0.3 * v; } return x; };
  for (const hz of [82.41, 110, 146.83, 196, 261.63, 349.23, 440, 659.25, 809, 858, 880]) for (const h of [[1], [1, 0.5, 0.3]]) {
    const got = run(tone(hz, h)).pitch.median;
    assert.ok(Math.abs(cents(got, hz)) < 8, `${hz} Hz (${h.length} partials) read as ${got.toFixed(1)} Hz`);
  }
});

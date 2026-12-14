import { Analysis, Comparison, Recommendation, RecCategory } from './types';
import { summarizeRegion, RegionSummary } from './compare';

const fmt = (x: number, d = 0) => (Number.isFinite(x) ? x.toFixed(d) : '—');
const ts = (t: number) => { const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s.toFixed(1).padStart(4, '0')}`; };

export interface CoachResult { recommendations: Recommendation[]; strengths: { category: RecCategory; text: string }[]; }

export function coach(ref: Analysis, user: Analysis, cmp: Comparison): CoachResult {
  const rs = cmp.section!, us = cmp.userSection!;
  const R: RegionSummary = summarizeRegion(ref, rs.start, rs.end);
  const U: RegionSummary = summarizeRegion(user, us.start, us.end);
  const recs: Recommendation[] = []; const strengths: CoachResult['strengths'] = [];
  let n = 0; const add = (r: Omit<Recommendation, 'id'>) => recs.push({ ...r, id: `r${++n}` });

  // 10. Recording quality (first: it qualifies everything else)
  if (U.snrDb < 18 || U.clippingPct > 0.05 || user.quality.peakDb < -30) {
    const issues = [U.snrDb < 18 ? `signal-to-noise ≈ ${fmt(U.snrDb)} dB` : '', U.clippingPct > 0.05 ? `clipping on ${fmt(U.clippingPct, 2)}% of samples` : '', user.quality.peakDb < -30 ? `low peak level (${fmt(user.quality.peakDb)} dBFS)` : ''].filter(Boolean).join(', ');
    add({ category: 'Recording quality', severity: U.snrDb < 12 ? 'important' : 'minor', detected: `Your take has ${issues}.`, where: 'Whole recording', why: 'Noise and clipping corrupt pitch and timbre measurements, so the rest of this report is less trustworthy.', how: 'Record in a quiet, soft-furnished room, 15–25 cm from the microphone, and turn off fans and notifications. Lower the input if peaks clip.', exercise: 'Record 10 s of silence and 10 s of a held “aa”; repeat until the Settings › Input check shows SNR above 25 dB.', target: 'SNR ≥ 25 dB, clipping 0%, peak level between −12 and −3 dBFS.', at: null });
  } else strengths.push({ category: 'Recording quality', text: `Clean take (SNR ≈ ${fmt(U.snrDb)} dB, no clipping).` });

  // 1. Pitch control — relative contour deviations
  const devs = cmp.deviations.slice().sort((a, b) => Math.abs(b.meanCents) * (b.refEnd - b.refStart) - Math.abs(a.meanCents) * (a.refEnd - a.refStart));
  if (cmp.relative.maeCents > 70 || devs.length) {
    const top = devs.slice(0, 3);
    const hi = devs.filter(d => d.direction === 'higher').length, lo = devs.length - hi;
    const tendency = hi > lo * 1.5 ? 'You tend to go higher than the reference contour.' : lo > hi * 1.5 ? 'You tend to stay lower than the reference contour.' : '';
    add({ category: 'Pitch control', severity: cmp.relative.maeCents > 150 ? 'important' : 'minor',
      detected: `Average contour difference after register normalisation is ${fmt(cmp.relative.maeCents)} ¢ (${fmt(cmp.relative.maeCents / 100, 1)} semitones). ${devs.length} sustained deviation region(s). ${tendency}`,
      where: top.length ? top.map(d => `ref ${ts(d.refStart)}–${ts(d.refEnd)} (you ${d.direction} by ${fmt(Math.abs(d.meanCents))} ¢)`).join('; ') : 'Spread across the passage',
      why: 'The melodic shape (where the voice rises, falls and rests) is what makes a recitation style recognisable; following it relative to your own comfortable register is the goal.',
      how: 'Loop the marked sections at 0.75× speed. Listen twice, then hum the contour without words, then recite. Compare the curves after each try.',
      exercise: 'Echo practice: select the region in Comparison Studio, press Loop, and record 5 attempts, focusing only on the up/down movement.',
      target: `Bring the average relative difference below ${fmt(Math.max(50, cmp.relative.maeCents * 0.7))} ¢ and remove the largest deviation region.`,
      at: top[0] ? { refStart: top[0].refStart, refEnd: top[0].refEnd } : null });
  } else strengths.push({ category: 'Pitch control', text: `Contour closely follows the reference (avg ${fmt(cmp.relative.maeCents)} ¢ relative difference).` });

  // 2. Vocal range
  if (Number.isFinite(R.rangeSemis) && Number.isFinite(U.rangeSemis)) {
    if (U.rangeSemis < R.rangeSemis - 2) {
      add({ category: 'Vocal range', severity: U.rangeSemis < R.rangeSemis - 5 ? 'important' : 'minor', detected: `Your pitch range in this passage is ${fmt(U.rangeSemis, 1)} semitones; the reference uses ${fmt(R.rangeSemis, 1)}.`, where: `Ref ${ts(rs.start)}–${ts(rs.end)}`, why: 'A narrower range flattens the melodic movement. Range should grow from your comfortable centre, not by pushing the top.', how: 'Practise comfortable ascending and descending patterns. Stop a step below any strain; range grows over weeks.', exercise: 'Five-note scale on “ah” (1-2-3-4-5-4-3-2-1), starting at your median pitch, moving up and down a semitone per repetition, 5 minutes daily. Never force high notes.', target: `Widen the robust range in this passage toward ${fmt(Math.min(R.rangeSemis, U.rangeSemis + 3), 1)} semitones with no strain.`, at: null });
    } else if (U.rangeSemis > R.rangeSemis + 4) {
      add({ category: 'Vocal range', severity: 'minor', detected: `You move across ${fmt(U.rangeSemis, 1)} semitones, wider than the reference (${fmt(R.rangeSemis, 1)}).`, where: `Ref ${ts(rs.start)}–${ts(rs.end)}`, why: 'Excess range often comes from overshooting peaks or pitch drops at phrase ends.', how: 'Aim peaks at the same relative height as the reference; keep phrase endings supported.', exercise: 'Recite the passage on a single comfortable pitch (monotone) once, then add only the movements you hear in the reference.', target: `Robust range within ±2 semitones of ${fmt(R.rangeSemis, 1)}.`, at: null });
    } else strengths.push({ category: 'Vocal range', text: `Range (${fmt(U.rangeSemis, 1)} st) is similar to the reference (${fmt(R.rangeSemis, 1)} st).` });
  }
  if (Math.abs(cmp.registerOffsetSemis) >= 3) strengths.push({ category: 'Vocal range', text: `You recite ${fmt(Math.abs(cmp.registerOffsetSemis), 1)} semitones ${cmp.registerOffsetSemis > 0 ? 'higher' : 'lower'} than the reference overall. That is normal register difference and is not counted as an error.` });

  // 3. Pitch stability
  const rStd = R.sustainedStdCents, uStd = U.sustainedStdCents;
  if (Number.isFinite(uStd) && (uStd > (Number.isFinite(rStd) ? rStd + 8 : 25) || U.jitterCents > (R.jitterCents || 8) * 1.6)) {
    const worst = user.sustained.filter(s => s.start >= us.start && s.end <= us.end).sort((a, b) => b.stdCents - a.stdCents).slice(0, 2);
    add({ category: 'Pitch stability', severity: uStd > 35 ? 'important' : 'minor', detected: `Held vowels vary by ${fmt(uStd)} ¢ (reference ${fmt(rStd)} ¢); frame-to-frame fluctuation ${fmt(U.jitterCents, 1)} ¢ vs ${fmt(R.jitterCents, 1)} ¢.`, where: worst.length ? worst.map(s => `your take ${ts(s.start)}–${ts(s.end)}`).join('; ') : 'Sustained vowels', why: 'Unintended wobble on elongated vowels sounds unsteady and usually comes from uneven breath pressure.', how: 'Practise controlled sustained vowels with steady, low breath support. Keep the jaw and throat relaxed.', exercise: 'Hold “aa” for 6–8 s at a comfortable pitch while watching Live Training. Keep the line flat. 5 repetitions, rest between.', target: `Sustained-vowel variability ≤ ${fmt(Math.max(12, Number.isFinite(rStd) ? rStd + 4 : 20))} ¢.`, at: null });
  } else if (Number.isFinite(uStd)) strengths.push({ category: 'Pitch stability', text: `Held vowels are steady (${fmt(uStd)} ¢ variability).` });

  // 4. Transition smoothness
  if (Number.isFinite(U.smoothPct) && Number.isFinite(R.smoothPct) && (U.smoothPct < R.smoothPct - 15 || (U.transVelocity > R.transVelocity * 1.6 && U.transVelocity > 20))) {
    add({ category: 'Transition smoothness', severity: 'minor', detected: `${fmt(U.smoothPct)}% of your note changes are smooth vs ${fmt(R.smoothPct)}% in the reference; median transition speed ${fmt(U.transVelocity)} st/s vs ${fmt(R.transVelocity)} st/s.`, where: 'Note-to-note movements inside phrases', why: 'Abrupt jumps between pitches sound less connected than the gradual glides typical of measured recitation.', how: 'Practise gliding between two pitches slowly, then faster, without breaking the sound.', exercise: 'Sirens: glide “ng” or “oo” from low to mid and back over 3 s, 6 times; then glide between the two notes of the hardest transition.', target: `Smooth transitions ≥ ${fmt(Math.min(95, R.smoothPct - 5))}%.`, at: null });
  } else if (Number.isFinite(U.smoothPct)) strengths.push({ category: 'Transition smoothness', text: `Transitions are as connected as the reference (${fmt(U.smoothPct)}% smooth).` });

  // 5. Breath management — phrase length & end-of-phrase drops
  const shortPh = cmp.phrases.filter(p => p.durationRatio < 0.75 && p.refDuration > 1);
  const dropWorse = Number.isFinite(U.endDropCents) && U.endDropCents < (Number.isFinite(R.endDropCents) ? R.endDropCents - 40 : -60);
  if (shortPh.length || dropWorse) {
    add({ category: 'Breath management', severity: shortPh.length > 2 || dropWorse ? 'important' : 'minor', detected: [shortPh.length ? `${shortPh.length} phrase(s) are more than 25% shorter than the reference.` : '', dropWorse ? `Your pitch falls by ${fmt(-U.endDropCents)} ¢ at the end of held notes (reference: ${fmt(-R.endDropCents)} ¢).` : ''].filter(Boolean).join(' '), where: shortPh.slice(0, 3).map(p => `phrase ${p.index + 1} (ref ${ts(p.refStart)})`).join(', ') || 'Ends of sustained phrases', why: 'Running out of air shortens phrases and makes pitch sag at the end, often forcing stops at unplanned places.', how: 'Plan breaths before long phrases, take low (abdominal) breaths, and release air slowly.', exercise: 'Breath pacing: inhale 4 counts, hold 2, exhale on “sss” for 12–20 counts. Then recite the long phrase on one breath at 0.75× speed.', target: dropWorse ? `End-of-note fall smaller than ${fmt(Math.max(30, -R.endDropCents + 20))} ¢.` : 'Each phrase at least 85% of the reference duration.', at: shortPh[0] ? { refStart: shortPh[0].refStart, refEnd: shortPh[0].refEnd } : null });
  } else strengths.push({ category: 'Breath management', text: 'Phrase lengths and endings hold up against the reference.' });

  // 6. Vocal dynamics
  const eCorr = cmp.metrics.find(m => m.key === 'energyCorr')?.user ?? NaN;
  if ((Number.isFinite(U.dynamicRangeDb) && U.dynamicRangeDb < R.dynamicRangeDb - 6) || (Number.isFinite(eCorr) && eCorr < 0.3)) {
    add({ category: 'Vocal dynamics', severity: 'minor', detected: `Your dynamic range is ${fmt(U.dynamicRangeDb)} dB vs ${fmt(R.dynamicRangeDb)} dB; loudness-contour correlation r = ${fmt(eCorr, 2)}.`, where: `Ref ${ts(rs.start)}–${ts(rs.end)}`, why: 'Loudness shaping (swelling on elongations, softer endings) carries much of a reciter\'s expression.', how: 'Shape volume with breath, not throat pressure. Keep distance from the microphone constant.', exercise: 'Messa di voce: on one comfortable pitch, grow from soft to medium and back over 6 s, keeping pitch steady.', target: `Dynamic range within 4 dB of ${fmt(R.dynamicRangeDb)} dB and loudness correlation ≥ 0.5.`, at: null });
  } else if (Number.isFinite(U.dynamicRangeDb)) strengths.push({ category: 'Vocal dynamics', text: `Loudness shaping is comparable (range ${fmt(U.dynamicRangeDb)} dB).` });

  // 7. Tone and resonance
  const hnrLow = Number.isFinite(U.hnrDb) && Number.isFinite(R.hnrDb) && U.hnrDb < R.hnrDb - 4;
  const bright = Number.isFinite(U.brightness) && Number.isFinite(R.brightness) ? (U.brightness - R.brightness) * 100 : NaN;
  if (hnrLow || Math.abs(bright) > 12) {
    add({ category: 'Tone and resonance', severity: 'info', detected: [hnrLow ? `Periodicity (HNR estimate) is ${fmt(U.hnrDb, 1)} dB vs ${fmt(R.hnrDb, 1)} dB, suggesting a breathier or noisier tone.` : '', Math.abs(bright) > 12 ? `Energy above 1.5 kHz is ${fmt(U.brightness * 100)}% vs ${fmt(R.brightness * 100)}% (${bright > 0 ? 'brighter' : 'darker'}).` : ''].filter(Boolean).join(' '), where: 'Voiced frames', why: 'Tone colour differs naturally between voices and microphones. Treat this as a hint, not a target.', how: hnrLow ? 'Aim for clear, fully voiced vowels with gentle closure rather than a whispery onset.' : 'Experiment with vowel space (open jaw, lifted soft palate) for a rounder tone; do not imitate another person\'s timbre by force.', exercise: 'Hum on “mm” → open to “maa” on one pitch, 8 repetitions, feeling vibration in the face; then recite one phrase keeping that resonance.', target: hnrLow ? `HNR estimate within 3 dB of ${fmt(R.hnrDb, 1)} dB on the same microphone.` : 'Consistent tone between takes (brightness changes < 5 points).', at: null });
  } else strengths.push({ category: 'Tone and resonance', text: 'Measured tone colour and periodicity are in a similar range to the reference.' });

  // 8. Phrase consistency
  if ((U.phraseCv > R.phraseCv + 0.2) || cmp.phraseConsistencyCents > 60) {
    add({ category: 'Phrase consistency', severity: 'minor', detected: `Phrase-length variation CV ${fmt(U.phraseCv, 2)} vs ${fmt(R.phraseCv, 2)}; contour accuracy varies by ${fmt(cmp.phraseConsistencyCents)} ¢ between phrases.`, where: cmp.weakest.length ? `Weakest phrases: ${cmp.weakest.map(i => i + 1).join(', ')}` : 'Across phrases', why: 'Strong in some phrases and weak in others usually means memory of the melody is uneven, or breath runs out on certain phrases.', how: 'Practise the weakest phrases on their own, then join them to their neighbours.', exercise: 'Chain practice: phrase N alone ×3, then N−1 + N ×2, then N + N+1 ×2.', target: 'Per-phrase contour difference spread below 40 ¢.', at: null });
  } else strengths.push({ category: 'Phrase consistency', text: 'Accuracy is consistent across phrases.' });

  // 9. Articulation — honest limitation
  add({ category: 'Articulation', severity: 'info', detected: 'Articulation and Tajweed are not measured. Pitch and loudness analysis cannot judge makharij, sifat or rules of recitation.', where: '—', why: 'Correct letters and rules come before melody. Melodic similarity never implies correct recitation.', how: 'Have a qualified teacher review your recitation. Use this lab only for the vocal side (pitch, breath, steadiness).', exercise: 'Record the same passage slowly (tahqiq pace) and review it with your teacher.', target: 'Teacher sign-off on the passage before melodic practice.', at: null });

  const order = { important: 0, minor: 1, info: 2 } as const;
  recs.sort((a, b) => order[a.severity] - order[b.severity]);
  return { recommendations: recs, strengths };
}

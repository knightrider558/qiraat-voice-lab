import { NoteEvent, SustainedSegment, Transition } from './types';
import { hzToMidi, linearSlope, median, std, mean } from './stats';

export const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

export function describeHz(hz: number, a4 = 440) {
  const m = hzToMidi(hz, a4);
  const nearest = Math.round(m);
  const cents = Math.round((m - nearest) * 100);
  const name = NOTE_NAMES[((nearest % 12) + 12) % 12];
  const octave = Math.floor(nearest / 12) - 1;
  return { midi: m, nearest, cents, name, octave, label: `${name}${octave}` };
}

/** Runs of consecutive finite values in a frame array. */
export function voicedRuns(f0: Float32Array): [number, number][] {
  const runs: [number, number][] = []; let s = -1;
  for (let i = 0; i <= f0.length; i++) {
    const v = i < f0.length && Number.isFinite(f0[i]);
    if (v && s < 0) s = i; else if (!v && s >= 0) { runs.push([s, i]); s = -1; }
  }
  return runs;
}

const centsOf = (hz: number, ref: number) => 1200 * Math.log2(hz / ref);

/**
 * Sustained-pitch segments: voiced stretches that stay within a tolerance band
 * of their running mean for at least `minMs`. In recitation these correspond
 * mostly to elongated vowels (madd) and held syllables. This is a pitch-based
 * proxy; it does not know phonetics.
 */
export function findSustained(f0: Float32Array, hopSec: number, minMs = 250, tolCents = 60): [number, number][] {
  const segs: [number, number][] = [];
  const minLen = Math.max(3, Math.round(minMs / 1000 / hopSec));
  for (const [rs, re] of voicedRuns(f0)) {
    let s = rs;
    while (s < re) {
      let e = s + 1; let sum = Math.log2(f0[s]); let n = 1;
      while (e < re) {
        const lg = Math.log2(f0[e]);
        if (Math.abs((lg - sum / n) * 1200) > tolCents) break;
        sum += lg; n++; e++;
      }
      if (e - s >= minLen) { segs.push([s, e]); s = e; } else s++;
    }
  }
  return segs;
}

export function detectVibrato(cents: number[], hopSec: number): { rateHz: number; extentCents: number } | null {
  const n = cents.length; if (n * hopSec < 0.6) return null;
  const slope = linearSlope(cents, 1); const m = mean(cents);
  const y = cents.map((c, i) => c - m - slope * (i - (n - 1) / 2));
  const minLag = Math.max(2, Math.floor(1 / (8 * hopSec))), maxLag = Math.min(n - 2, Math.ceil(1 / (3.5 * hopSec)));
  if (maxLag <= minLag) return null;
  let e0 = 0; for (const v of y) e0 += v * v; if (e0 <= 0) return null;
  let best = -1, bestR = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let r = 0; for (let i = 0; i + lag < n; i++) r += y[i] * y[i + lag];
    r /= e0 * (n - lag) / n;
    if (r > bestR) { bestR = r; best = lag; }
  }
  const extent = (std(y) || 0) * Math.SQRT2; // half peak-to-peak of a sinusoid
  if (best < 0 || bestR < 0.35 || extent < 12) return null;
  return { rateHz: 1 / (best * hopSec), extentCents: extent };
}

export function analyseSustained(f0: Float32Array, conf: Float32Array, hopSec: number, a4: number) {
  const raw = findSustained(f0, hopSec);
  const sustained: SustainedSegment[] = [];
  const notes: NoteEvent[] = [];
  for (const [s, e] of raw) {
    const hz: number[] = []; const cf: number[] = [];
    for (let i = s; i < e; i++) { hz.push(f0[i]); cf.push(conf[i]); }
    const medHz = median(hz);
    const cents = hz.map(h => centsOf(h, medHz));
    const diffs: number[] = []; for (let i = 1; i < cents.length; i++) diffs.push(Math.abs(cents[i] - cents[i - 1]));
    const tail = Math.min(cents.length, Math.max(3, Math.round(0.15 / hopSec)));
    const head = cents.slice(0, Math.max(1, cents.length - tail));
    const endDrop = median(cents.slice(cents.length - tail)) - median(head);
    sustained.push({
      start: s * hopSec, end: e * hopSec, meanHz: medHz,
      stdCents: std(cents) || 0, jitterCents: diffs.length ? median(diffs) : 0,
      driftCentsPerSec: linearSlope(cents, hopSec), endDropCents: endDrop,
      vibrato: detectVibrato(cents, hopSec),
    });
    const meanConf = mean(cf);
    if (meanConf >= 0.6) {
      const d = describeHz(medHz, a4);
      notes.push({ start: s * hopSec, end: e * hopSec, hz: medHz, midi: d.midi, name: d.name, octave: d.octave, cents: d.cents, stabilityCents: std(cents) || 0, conf: meanConf });
    }
  }
  return { sustained, notes };
}

export function buildTransitions(notes: NoteEvent[], maxGapSec = 0.35): Transition[] {
  const out: Transition[] = [];
  for (let i = 1; i < notes.length; i++) {
    const a = notes[i - 1], b = notes[i];
    const gap = b.start - a.end;
    if (gap > maxGapSec) continue; // separated by a pause: not a connected transition
    const interval = b.midi - a.midi;
    if (Math.abs(interval) < 0.3) continue;
    const dur = Math.max(gap, 0.01);
    const velocity = Math.abs(interval) / dur;
    // A connected move slower than ~40 semitones/s, or any step under 2 semitones, reads as smooth.
    out.push({ from: i - 1, to: i, start: a.end, end: b.start, intervalSemis: interval, durationSec: gap, velocity, smooth: velocity < 40 || Math.abs(interval) < 2 });
  }
  return out;
}

/** Quarter-tone (24-bin) pitch-class histogram, bin 0 = C. Exploratory only. */
export function pitchClass24(f0: Float32Array, a4: number): number[] {
  const h = new Array(24).fill(0); let n = 0;
  for (let i = 0; i < f0.length; i++) {
    const v = f0[i]; if (!Number.isFinite(v)) continue;
    const m = hzToMidi(v, a4); const b = ((Math.round(m * 2) % 24) + 24) % 24; h[b]++; n++;
  }
  return n ? h.map(c => c / n) : h;
}

// Synthetic audio fixtures with known ground truth.
export const SR = 16000;

/** Phase-continuous harmonic voice: f0(t) and amp(t) callbacks; NaN f0 => silence. */
export function voice(durSec: number, f0: (t: number) => number, amp: (t: number) => number = () => 0.5,
  harmonics: number[] = [1, 0.6, 0.4, 0.25, 0.15, 0.1], sr = SR, seed = 1): Float32Array {
  const n = Math.round(durSec * sr); const x = new Float32Array(n); let ph = 0;
  let s = seed; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5;
  for (let i = 0; i < n; i++) {
    const t = i / sr; const f = f0(t);
    if (!Number.isFinite(f)) { x[i] = 0; continue; }
    ph += (2 * Math.PI * f) / sr; let v = 0;
    for (let h = 0; h < harmonics.length; h++) if ((h + 1) * f < sr / 2) v += harmonics[h] * Math.sin((h + 1) * ph);
    x[i] = amp(t) * v / 2 + rnd() * 1e-4;
  }
  return x;
}

export function sine(hz: number, durSec: number, amp = 0.5, sr = SR) { return voice(durSec, () => hz, () => amp, [1], sr); }

export function addNoise(x: Float32Array, snrDb: number, seed = 7) {
  let e = 0; for (const v of x) e += v * v; e /= x.length; const ne = e / 10 ** (snrDb / 10); const a = Math.sqrt(ne * 12);
  let s = seed; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5;
  return x.map(v => v + a * rnd());
}

export function concat(...parts: Float32Array[]) { const n = parts.reduce((a, p) => a + p.length, 0); const o = new Float32Array(n); let k = 0; for (const p of parts) { o.set(p, k); k += p.length; } return o; }
export const silence = (sec: number, sr = SR) => new Float32Array(Math.round(sec * sr));

/** A recitation-like melodic line: list of [durationSec, startHz, endHz, vibratoCents] with a pause marker (hz = 0). */
export type Seg = [number, number, number, number?];
export function melody(segs: Seg[], semitoneShift = 0, timeScale = 1, sr = SR): Float32Array {
  const k = Math.pow(2, semitoneShift / 12);
  const edges: { t0: number; t1: number; a: number; b: number; vib: number }[] = []; let t = 0;
  for (const [d, a, b, vib] of segs) { const dd = d * timeScale; edges.push({ t0: t, t1: t + dd, a: a * k, b: b * k, vib: vib ?? 0 }); t += dd; }
  const f0 = (tt: number) => {
    const e = edges.find(q => tt >= q.t0 && tt < q.t1); if (!e || e.a === 0) return NaN;
    const r = (tt - e.t0) / (e.t1 - e.t0); const base = e.a * Math.pow(e.b / e.a, r);
    return base * Math.pow(2, (e.vib * Math.sin(2 * Math.PI * 5.5 * tt)) / 1200);
  };
  const amp = (tt: number) => { const e = edges.find(q => tt >= q.t0 && tt < q.t1); if (!e || e.a === 0) return 0; const r = Math.min(tt - e.t0, e.t1 - tt); return 0.5 * Math.min(1, r / 0.02); };
  return voice(t, f0, amp, undefined, sr);
}

export const SOURCE = (dur: number) => ({ fileName: 'synthetic.wav', mimeType: 'audio/wav', sizeBytes: 0, durationSec: dur, channels: 1, analysisSampleRate: SR, isVideo: false });

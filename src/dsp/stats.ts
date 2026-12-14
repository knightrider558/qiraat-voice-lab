export function finiteValues(a: ArrayLike<number>): number[] {
  const out: number[] = [];
  for (let i = 0; i < a.length; i++) { const v = a[i]; if (Number.isFinite(v)) out.push(v); }
  return out;
}

export function percentile(values: number[], p: number): number {
  if (!values.length) return NaN;
  const s = values.slice().sort((x, y) => x - y);
  const idx = (s.length - 1) * Math.min(1, Math.max(0, p / 100));
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return lo === hi ? s[lo] : s[lo] + (s[hi] - s[lo]) * (idx - lo);
}

export const median = (v: number[]) => percentile(v, 50);

export function mean(v: number[]): number {
  if (!v.length) return NaN;
  let s = 0; for (const x of v) s += x; return s / v.length;
}

export function std(v: number[]): number {
  if (v.length < 2) return NaN;
  const m = mean(v); let s = 0; for (const x of v) s += (x - m) ** 2; return Math.sqrt(s / (v.length - 1));
}

export function pearson(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length); if (n < 3) return NaN;
  let ma = 0, mb = 0; for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; } ma /= n; mb /= n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { const da = a[i] - ma, db = b[i] - mb; sab += da * db; saa += da * da; sbb += db * db; }
  if (saa === 0 || sbb === 0) return NaN;
  return sab / Math.sqrt(saa * sbb);
}

export function linearSlope(y: number[], dt: number): number {
  const n = y.length; if (n < 2) return 0;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) { const x = i * dt; sx += x; sy += y[i]; sxx += x * x; sxy += x * y[i]; }
  const d = n * sxx - sx * sx; return d === 0 ? 0 : (n * sxy - sx * sy) / d;
}

export function medianFilter(a: Float32Array, k: number): Float32Array {
  // NaN-aware: only filters finite runs, preserving NaN gaps.
  const out = new Float32Array(a.length); const h = Math.floor(k / 2); const buf: number[] = [];
  for (let i = 0; i < a.length; i++) {
    if (!Number.isFinite(a[i])) { out[i] = NaN; continue; }
    buf.length = 0;
    for (let j = i - h; j <= i + h; j++) if (j >= 0 && j < a.length && Number.isFinite(a[j])) buf.push(a[j]);
    buf.sort((x, y) => x - y); out[i] = buf[buf.length >> 1];
  }
  return out;
}

export const hzToMidi = (hz: number, a4 = 440) => 69 + 12 * Math.log2(hz / a4);
export const midiToHz = (m: number, a4 = 440) => a4 * Math.pow(2, (m - 69) / 12);
export const dbToLin = (db: number) => Math.pow(10, db / 20);
export const linToDb = (x: number) => 20 * Math.log10(Math.max(x, 1e-10));

export const round = (x: number, d = 2) => Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : x;

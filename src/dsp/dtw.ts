// Multiscale dynamic time warping (FastDTW-style, two levels).
// A coarse full DTW finds the rough alignment; the fine pass is restricted to a
// band of `radius` frames around the up-projected coarse path, keeping memory
// at O(n·radius) so long recitations can be aligned in the browser.

export type CostFn = (i: number, j: number) => number;

export interface DtwPath { i: Int32Array; j: Int32Array; cost: number; }

/**
 * `stepPenalty` is added to every horizontal/vertical move. Without it DTW can
 * "explain away" a wrong note by stretching time onto a neighbouring note of the
 * right height; the penalty makes that cheaper to report as a deviation.
 */
export function dtwBanded(n: number, m: number, cost: CostFn, band: (i: number) => [number, number], stepPenalty = 0): DtwPath {
  const lo = new Int32Array(n), hi = new Int32Array(n);
  for (let i = 0; i < n; i++) { const [a, b] = band(i); lo[i] = Math.max(0, a); hi[i] = Math.min(m - 1, b); }
  // ensure connectivity between consecutive rows
  for (let i = 1; i < n; i++) { if (lo[i] > hi[i - 1] + 1) lo[i] = hi[i - 1] + 1; if (hi[i] < lo[i]) hi[i] = lo[i]; }
  lo[0] = 0; hi[n - 1] = m - 1; if (lo[n - 1] > m - 1) lo[n - 1] = m - 1;
  const rows: Float64Array[] = [];
  const INF = Number.POSITIVE_INFINITY;
  for (let i = 0; i < n; i++) {
    const w = hi[i] - lo[i] + 1; const row = new Float64Array(Math.max(1, w)).fill(INF); rows.push(row);
    for (let j = lo[i]; j <= hi[i]; j++) {
      const c = cost(i, j); let best = INF;
      if (i === 0 && j === 0) best = 0;
      if (j - 1 >= lo[i]) best = Math.min(best, row[j - 1 - lo[i]] + stepPenalty);
      if (i > 0) {
        const p = rows[i - 1], pl = lo[i - 1], ph = hi[i - 1];
        if (j >= pl && j <= ph) best = Math.min(best, p[j - pl] + stepPenalty);
        if (j - 1 >= pl && j - 1 <= ph) best = Math.min(best, p[j - 1 - pl]);
      }
      row[j - lo[i]] = best + c;
    }
  }
  // backtrack
  const pi: number[] = [], pj: number[] = []; let i = n - 1, j = m - 1;
  const at = (a: number, b: number) => (b >= lo[a] && b <= hi[a] ? rows[a][b - lo[a]] : INF);
  while (i > 0 || j > 0) {
    pi.push(i); pj.push(j);
    const d = i > 0 && j > 0 ? at(i - 1, j - 1) : INF, u = i > 0 ? at(i - 1, j) + stepPenalty : INF, l = j > 0 ? at(i, j - 1) + stepPenalty : INF;
    if (d <= u && d <= l) { i--; j--; } else if (u <= l) i--; else j--;
  }
  pi.push(0); pj.push(0); pi.reverse(); pj.reverse();
  return { i: Int32Array.from(pi), j: Int32Array.from(pj), cost: at(n - 1, m - 1) };
}

export function dtwFull(n: number, m: number, cost: CostFn, stepPenalty = 0): DtwPath {
  return dtwBanded(n, m, cost, () => [0, m - 1], stepPenalty);
}

/** Two-level multiscale DTW. `costAt(scale)` must return a cost function at that decimation. */
export function dtwMultiscale(n: number, m: number, costAt: (factor: number) => CostFn, factor = 5, radius = 12, stepPenalty = 0): DtwPath {
  if (n * m <= 1_500_000) return dtwFull(n, m, costAt(1), stepPenalty);
  let f = factor; while (Math.ceil(n / f) * Math.ceil(m / f) > 2_500_000) f *= 2;
  const cn = Math.ceil(n / f), cm = Math.ceil(m / f);
  const coarse = dtwFull(cn, cm, costAt(f), stepPenalty);
  const lo = new Int32Array(n).fill(m), hi = new Int32Array(n).fill(-1);
  for (let k = 0; k < coarse.i.length; k++) {
    const ci = coarse.i[k], cj = coarse.j[k];
    for (let a = ci * f; a < Math.min(n, (ci + 1) * f); a++) {
      lo[a] = Math.min(lo[a], cj * f - radius); hi[a] = Math.max(hi[a], (cj + 1) * f - 1 + radius);
    }
  }
  return dtwBanded(n, m, costAt(1), i => [lo[i], hi[i]], stepPenalty);
}

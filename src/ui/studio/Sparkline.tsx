import React, { useMemo } from 'react';
import type { Analysis } from '../../dsp/types';

/** Tiny SVG signature of a voice: real pitch contour, downsampled. */
export function Sparkline({ a, w = 96, h = 30 }: { a: Analysis; w?: number; h?: number }) {
  const d = useMemo(() => {
    const f = a.frames.f0; const n = f.length; const step = Math.max(1, Math.floor(n / 120)); const pts: (number | null)[] = [];
    for (let i = 0; i < n; i += step) { let s = 0, c = 0; for (let k = i; k < Math.min(n, i + step); k++) if (Number.isFinite(f[k])) { s += Math.log2(f[k]); c++; } pts.push(c ? s / c : null); }
    const vals = pts.filter((x): x is number => x != null); if (!vals.length) return '';
    const lo = Math.min(...vals), hi = Math.max(...vals) + 1e-6; let out = '', pen = false;
    pts.forEach((v, i) => { if (v == null) { pen = false; return; } const x = (i / Math.max(1, pts.length - 1)) * w, y = h - 3 - ((v - lo) / (hi - lo)) * (h - 6); out += `${pen ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`; pen = true; });
    return out;
  }, [a, w, h]);
  return <svg className="sparkline" viewBox={`0 0 ${w} ${h}`} width={w} height={h} aria-hidden><path d={d} fill="none" stroke="url(#spg)" strokeWidth="1.6" strokeLinecap="round" /><defs><linearGradient id="spg"><stop offset="0" style={{ stopColor: 'var(--t-ref-soft)' }} /><stop offset="1" style={{ stopColor: 'var(--t-ref)' }} /></linearGradient></defs></svg>;
}

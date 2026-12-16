import { T, rgba, onTheme } from '../theme';
// Pure canvas drawing used by interactive charts and by exported reports.
import { describeHz } from '../../dsp/notes';

/** Chart colours, rebuilt from the live theme whenever it changes. */
export const C = {} as Record<'bg' | 'grid' | 'axis' | 'text' | 'muted' | 'ref' | 'user' | 'accent' | 'good' | 'warn' | 'head' | 'devHi' | 'devLo' | 'sel' | 'sustained', string>;
function buildC() {
  Object.assign(C, {
    bg: T.canvas, grid: T.grid, axis: T.line2, text: T.ink, muted: T.muted, ref: T.ref, user: T.user, accent: T.accent, good: T.goodLine, warn: T.warnLine, head: T.ink,
    devHi: rgba(T.user, 0.18), devLo: rgba(T.lo, 0.2), sel: rgba(T.sel, Math.min(0.5, T.selA1 * 0.8)), sustained: rgba(T.ref, 0.07),
  });
}
buildC(); onTheme(buildC);

export interface Series {
  values: ArrayLike<number>; t0?: number; hop?: number; times?: ArrayLike<number>;
  color: string; width?: number; dash?: number[]; label: string; dots?: boolean; alpha?: number;
}
export interface Band { t0: number; t1: number; color: string; label?: string; }
export interface HLine { y: number; color: string; label?: string; }
export type YMode = 'logHz' | 'linear';
export interface ChartSpec {
  view: { t0: number; t1: number }; series: Series[]; yMode: YMode; yRange: [number, number];
  bands?: Band[]; hLines?: HLine[]; selection?: { t0: number; t1: number } | null; playheads?: { t: number; color: string }[];
  yLabel?: string; yUnit?: string; noteAxis?: boolean; hover?: number | null; a4?: number;
}

export const PAD = { l: 52, r: 44, t: 10, b: 22 };

export function niceTimeStep(span: number, px: number) {
  const target = span / Math.max(2, px / 90); const steps = [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  return steps.find(s => s >= target) ?? 600;
}
export const fmtTime = (t: number) => { const m = Math.floor(t / 60); const s = t - m * 60; return m ? `${m}:${s.toFixed(s < 10 ? 1 : 0).padStart(4, '0')}` : `${s.toFixed(s < 10 ? 1 : 0)}s`; };

const HZ_TICKS = [40, 50, 60, 70, 80, 100, 120, 150, 200, 250, 300, 400, 500, 600, 800, 1000, 1200, 1500, 2000, 3000, 4000, 5000, 6000, 8000];

export function makeScales(spec: ChartSpec, w: number, h: number) {
  const { t0, t1 } = spec.view; const [y0, y1] = spec.yRange; const pw = w - PAD.l - PAD.r, ph = h - PAD.t - PAD.b;
  const x = (t: number) => PAD.l + ((t - t0) / (t1 - t0)) * pw;
  const tx = (px: number) => t0 + ((px - PAD.l) / pw) * (t1 - t0);
  const ly0 = spec.yMode === 'logHz' ? Math.log(y0) : y0, ly1 = spec.yMode === 'logHz' ? Math.log(y1) : y1;
  const y = (v: number) => { const lv = spec.yMode === 'logHz' ? Math.log(v) : v; return PAD.t + ph - ((lv - ly0) / (ly1 - ly0)) * ph; };
  return { x, y, tx, pw, ph };
}

export function drawChart(ctx: CanvasRenderingContext2D, w: number, h: number, spec: ChartSpec) {
  const { x, y, pw, ph } = makeScales(spec, w, h); const { t0, t1 } = spec.view;
  ctx.fillStyle = C.bg; ctx.fillRect(0, 0, w, h);
  ctx.font = '10px ui-sans-serif, system-ui, sans-serif'; ctx.textBaseline = 'middle';
  ctx.save(); ctx.beginPath(); ctx.rect(PAD.l, PAD.t, pw, ph); ctx.clip();
  for (const b of spec.bands ?? []) { if (b.t1 < t0 || b.t0 > t1) continue; ctx.fillStyle = b.color; ctx.fillRect(x(b.t0), PAD.t, Math.max(1, x(b.t1) - x(b.t0)), ph); }
  if (spec.selection) { const s = spec.selection; ctx.fillStyle = C.sel; ctx.fillRect(x(s.t0), PAD.t, x(s.t1) - x(s.t0), ph); ctx.strokeStyle = C.ref; ctx.globalAlpha = 0.6; ctx.strokeRect(x(s.t0), PAD.t + 0.5, x(s.t1) - x(s.t0), ph - 1); ctx.globalAlpha = 1; }
  ctx.restore();
  // y grid
  const [ya, yb] = spec.yRange; ctx.lineWidth = 1;
  const ticks = spec.yMode === 'logHz' ? HZ_TICKS.filter(v => v >= ya && v <= yb) : linTicks(ya, yb, 6);
  for (const v of ticks) {
    const yy = Math.round(y(v)) + 0.5; ctx.strokeStyle = C.grid; ctx.beginPath(); ctx.moveTo(PAD.l, yy); ctx.lineTo(PAD.l + pw, yy); ctx.stroke();
    ctx.fillStyle = C.muted; ctx.textAlign = 'right'; ctx.fillText(fmtNum(v), PAD.l - 6, yy);
  }
  if (spec.noteAxis && spec.yMode === 'logHz') {
    ctx.textAlign = 'left'; let lastY = Infinity;
    for (let m = Math.ceil(12 * Math.log2(ya / 440) + 69); m <= 12 * Math.log2(yb / 440) + 69; m++) {
      const hz = 440 * 2 ** ((m - 69) / 12) * ((spec.a4 ?? 440) / 440); const d = describeHz(hz, spec.a4);
      if (d.name.length > 1 && pw > 0) continue; // naturals only to avoid clutter
      const yy = y(hz); if (Math.abs(lastY - yy) < 11) continue; lastY = yy; ctx.fillStyle = d.name === 'C' ? C.text : C.muted; ctx.fillText(d.label, PAD.l + pw + 6, yy);
    }
  }
  // x grid
  const step = niceTimeStep(t1 - t0, pw);
  for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) {
    const xx = Math.round(x(t)) + 0.5; ctx.strokeStyle = C.grid; ctx.beginPath(); ctx.moveTo(xx, PAD.t); ctx.lineTo(xx, PAD.t + ph); ctx.stroke();
    ctx.fillStyle = C.muted; ctx.textAlign = 'center'; ctx.fillText(fmtTime(t), xx, h - PAD.b / 2);
  }
  for (const l of spec.hLines ?? []) {
    const yy = y(l.y); if (yy < PAD.t || yy > PAD.t + ph) continue;
    ctx.strokeStyle = l.color; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(PAD.l, yy); ctx.lineTo(PAD.l + pw, yy); ctx.stroke(); ctx.setLineDash([]);
    if (l.label) { ctx.fillStyle = l.color; ctx.textAlign = 'left'; ctx.fillText(l.label, PAD.l + 4, yy - 7); }
  }
  // series
  ctx.save(); ctx.beginPath(); ctx.rect(PAD.l, PAD.t, pw, ph); ctx.clip();
  for (const s of spec.series) drawSeries(ctx, s, spec, x, y);
  for (const p of spec.playheads ?? []) { if (p.t < t0 || p.t > t1) continue; ctx.strokeStyle = p.color; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x(p.t), PAD.t); ctx.lineTo(x(p.t), PAD.t + ph); ctx.stroke(); }
  ctx.restore();
  if (spec.yLabel) { ctx.save(); ctx.translate(11, PAD.t + ph / 2); ctx.rotate(-Math.PI / 2); ctx.fillStyle = C.muted; ctx.textAlign = 'center'; ctx.fillText(spec.yLabel, 0, 0); ctx.restore(); }
  ctx.strokeStyle = C.axis; ctx.strokeRect(PAD.l + 0.5, PAD.t + 0.5, pw, ph);
  // hover readout
  if (spec.hover != null && spec.hover >= t0 && spec.hover <= t1) {
    const xx = x(spec.hover); ctx.strokeStyle = rgba(T.ink, 0.28); ctx.beginPath(); ctx.moveTo(xx, PAD.t); ctx.lineTo(xx, PAD.t + ph); ctx.stroke();
    const lines = [fmtTime(spec.hover)];
    for (const s of spec.series) { const v = valueAt(s, spec.hover); if (Number.isFinite(v)) lines.push(`${s.label}: ${fmtNum(v)}${spec.yUnit ?? ''}${spec.noteAxis ? ' ' + noteTag(v, spec.a4) : ''}`); }
    const bw = Math.max(...lines.map(l => ctx.measureText(l).width)) + 12, bh = lines.length * 14 + 6;
    let bx = xx + 8; if (bx + bw > PAD.l + pw) bx = xx - bw - 8;
    ctx.fillStyle = rgba(T.canvas, 0.97); ctx.strokeStyle = C.axis; ctx.fillRect(bx, PAD.t + 4, bw, bh); ctx.strokeRect(bx + 0.5, PAD.t + 4.5, bw, bh);
    ctx.textAlign = 'left'; lines.forEach((l, i) => { ctx.fillStyle = i === 0 ? C.muted : spec.series.find(s => l.startsWith(s.label))?.color ?? C.text; ctx.fillText(l, bx + 6, PAD.t + 14 + i * 14); });
  }
}

function noteTag(hz: number, a4?: number) { if (hz < 30) return ''; const d = describeHz(hz, a4); return `(${d.label} ${d.cents >= 0 ? '+' : ''}${d.cents}¢)`; }

export function valueAt(s: Series, t: number): number {
  if (s.times) { let best = -1, bd = Infinity; for (let i = 0; i < s.times.length; i++) { const d = Math.abs(s.times[i] - t); if (d < bd) { bd = d; best = i; } } return bd < 0.05 ? s.values[best] : NaN; }
  const i = Math.round((t - (s.t0 ?? 0)) / (s.hop ?? 0.01)); return i >= 0 && i < s.values.length ? s.values[i] : NaN;
}

function drawSeries(ctx: CanvasRenderingContext2D, s: Series, spec: ChartSpec, x: (t: number) => number, y: (v: number) => number) {
  const { t0, t1 } = spec.view; const n = s.values.length; if (!n) return;
  const tAt = (i: number) => (s.times ? s.times[i] : (s.t0 ?? 0) + i * (s.hop ?? 0.01));
  let a = 0, b = n - 1;
  if (!s.times) { const hop = s.hop ?? 0.01; a = Math.max(0, Math.floor((t0 - (s.t0 ?? 0)) / hop) - 1); b = Math.min(n - 1, Math.ceil((t1 - (s.t0 ?? 0)) / hop) + 1); }
  ctx.strokeStyle = s.color; ctx.fillStyle = s.color; ctx.lineWidth = s.width ?? 1.6; ctx.globalAlpha = s.alpha ?? 1; ctx.setLineDash(s.dash ?? []);
  ctx.lineJoin = 'round'; ctx.beginPath(); let pen = false; let lastT = -Infinity;
  const gapT = (s.hop ?? 0.02) * 3.5;
  for (let i = a; i <= b; i++) {
    const v = s.values[i]; const t = tAt(i);
    if (!Number.isFinite(v) || (spec.yMode === 'logHz' && v <= 0)) { pen = false; continue; }
    if (s.times && t - lastT > gapT) pen = false;
    const px = x(t), py = y(v);
    if (s.dots) { ctx.moveTo(px + 1.6, py); ctx.arc(px, py, 1.6, 0, Math.PI * 2); pen = false; }
    else if (!pen) { ctx.moveTo(px, py); pen = true; } else ctx.lineTo(px, py);
    lastT = t;
  }
  if (s.dots) ctx.fill(); else ctx.stroke();
  ctx.setLineDash([]); ctx.globalAlpha = 1;
}

function linTicks(a: number, b: number, n: number) {
  const span = b - a; const raw = span / n; const mag = 10 ** Math.floor(Math.log10(raw)); const step = [1, 2, 2.5, 5, 10].map(k => k * mag).find(k => k >= raw) ?? raw;
  const out: number[] = []; for (let v = Math.ceil(a / step) * step; v <= b + 1e-9; v += step) out.push(+v.toFixed(6)); return out;
}
export const fmtNum = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2));

// ------------------------------------------------------------- spectrogram
/** Perceptual dark→indigo→blue→cyan→white map, 256 entries RGB. */
export const SPEC_LUT = (() => {
  const stops: [number, number, number, number][] = [[0, 251, 249, 244], [0.3, 228, 224, 208], [0.55, 176, 186, 150], [0.75, 112, 126, 76], [0.9, 64, 68, 42], [1, 32, 32, 24]];
  const lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const v = i / 255; let k = 0; while (k < stops.length - 2 && v > stops[k + 1][0]) k++;
    const [p0, r0, g0, b0] = stops[k], [p1, r1, g1, b1] = stops[k + 1]; const f = (v - p0) / (p1 - p0);
    lut[i * 3] = r0 + (r1 - r0) * f; lut[i * 3 + 1] = g0 + (g1 - g0) * f; lut[i * 3 + 2] = b0 + (b1 - b0) * f;
  }
  return lut;
})();

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { T as TH, rgba, onTheme } from '../theme';
import { C, ChartSpec, drawChart, makeScales, PAD, SPEC_LUT, fmtTime, niceTimeStep } from './draw';
import type { NoteEvent, Peaks, Spectrogram as Spec } from '../../dsp/types';

export interface View { t0: number; t1: number; }
export type Tool = 'pan' | 'select';
export interface TimeProps {
  view: View; onView: (v: View) => void; duration: number; tool: Tool;
  selection?: View | null; onSelect?: (s: View | null) => void; onSeek?: (t: number) => void;
}

export function clampView(v: View, duration: number): View {
  let span = Math.min(Math.max(v.t1 - v.t0, 0.3), Math.max(duration, 0.3)); let t0 = v.t0;
  t0 = Math.max(0, Math.min(t0, Math.max(0, duration - span))); return { t0, t1: t0 + span };
}

function useCanvas(height: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, deps: unknown[]) {
  const ref = useRef<HTMLCanvasElement>(null); const [w, setW] = useState(600);
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(200, el.clientWidth))); ro.observe(el); setW(Math.max(200, el.clientWidth));
    return () => ro.disconnect();
  }, []);
  const [themeV, setThemeV] = useState(0); useEffect(() => onTheme(() => setThemeV(v => v + 1)), []); // repaint in a new theme
  useEffect(() => {
    const el = ref.current; if (!el) return; const dpr = Math.min(2, window.devicePixelRatio || 1);
    el.width = Math.round(w * dpr); el.height = Math.round(height * dpr);
    const ctx = el.getContext('2d')!; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); draw(ctx, w, height);
  }, [w, height, themeV, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ref, width: w };
}

/** Pointer/wheel interaction shared by all time-axis canvases. */
function useTimeInteraction(ref: React.RefObject<HTMLCanvasElement>, width: number, p: TimeProps, setHover?: (t: number | null) => void) {
  const st = useRef<{ x0: number; v0: View; mode: 'pan' | 'select' | null; t0: number; moved: boolean }>({ x0: 0, v0: p.view, mode: null, t0: 0, moved: false });
  const props = useRef(p); props.current = p;
  const toT = (px: number) => { const { view } = props.current; const pw = width - PAD.l - PAD.r; return view.t0 + ((px - PAD.l) / pw) * (view.t1 - view.t0); };
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) { // horizontal scroll pans
        e.preventDefault(); const { view, duration, onView } = props.current; const dt = (e.deltaX / width) * (view.t1 - view.t0);
        onView(clampView({ t0: view.t0 + dt, t1: view.t1 + dt }, duration)); return;
      }
      e.preventDefault(); const { view, duration, onView } = props.current; const r = el.getBoundingClientRect();
      const t = toT(e.clientX - r.left); const k = Math.pow(1.0015, e.deltaY);
      onView(clampView({ t0: t - (t - view.t0) * k, t1: t + (view.t1 - t) * k }, duration));
    };
    el.addEventListener('wheel', onWheel, { passive: false }); return () => el.removeEventListener('wheel', onWheel);
  }, [width]); // eslint-disable-line react-hooks/exhaustive-deps
  const local = (e: React.PointerEvent) => e.clientX - (e.currentTarget as HTMLElement).getBoundingClientRect().left;
  return {
    onPointerDown: (e: React.PointerEvent) => {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      const x = local(e); st.current = { x0: x, v0: props.current.view, mode: props.current.tool === 'select' || e.shiftKey ? 'select' : 'pan', t0: toT(x), moved: false };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const x = local(e); const s = st.current;
      if (!s.mode) { setHover?.(toT(x)); return; }
      if (Math.abs(x - s.x0) > 4) s.moved = true; if (!s.moved) return;
      const { duration, onView, onSelect } = props.current;
      if (s.mode === 'pan') { const pw = width - PAD.l - PAD.r; const dt = ((s.x0 - x) / pw) * (s.v0.t1 - s.v0.t0); onView(clampView({ t0: s.v0.t0 + dt, t1: s.v0.t1 + dt }, duration)); }
      else { const t = Math.max(0, Math.min(duration, toT(x))); onSelect?.({ t0: Math.min(s.t0, t), t1: Math.max(s.t0, t) }); }
    },
    onPointerUp: (e: React.PointerEvent) => { const s = st.current; if (s.mode && !s.moved) props.current.onSeek?.(Math.max(0, toT(local(e)))); s.mode = null; },
    onPointerLeave: () => setHover?.(null),
    onDoubleClick: () => props.current.onView({ t0: 0, t1: props.current.duration }),
  };
}

export function TimeChart(props: TimeProps & { spec: Omit<ChartSpec, 'view' | 'selection' | 'hover'>; height?: number; ariaLabel: string }) {
  const [hover, setHover] = useState<number | null>(null); const h = props.height ?? 240;
  const spec: ChartSpec = { ...props.spec, view: props.view, selection: props.selection ?? null, hover };
  const { ref, width } = useCanvas(h, (ctx, w, hh) => drawChart(ctx, w, hh, spec), [props.view, props.selection, hover, props.spec]);
  const handlers = useTimeInteraction(ref, width, props, setHover);
  return <canvas ref={ref} className="chart" style={{ height: h, cursor: props.tool === 'select' ? 'crosshair' : 'grab', touchAction: 'pan-y' }} role="img" aria-label={props.ariaLabel} {...handlers} />;
}

export function Waveform(props: TimeProps & { peaks: Peaks; color: string; height?: number; playheads?: { t: number; color: string }[]; label: string; bands?: { t0: number; t1: number; color: string }[] }) {
  const h = props.height ?? 90;
  const { ref, width } = useCanvas(h, (ctx, w, hh) => {
    const { view, peaks } = props; const pw = w - PAD.l - PAD.r; const mid = hh / 2; const x = (t: number) => PAD.l + ((t - view.t0) / (view.t1 - view.t0)) * pw;
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, w, hh);
    for (const b of props.bands ?? []) { ctx.fillStyle = b.color; ctx.fillRect(x(b.t0), 0, x(b.t1) - x(b.t0), hh); }
    if (props.selection) { ctx.fillStyle = C.sel; ctx.fillRect(x(props.selection.t0), 0, x(props.selection.t1) - x(props.selection.t0), hh); }
    ctx.fillStyle = props.color; ctx.globalAlpha = 0.85;
    const perPx = ((view.t1 - view.t0) * peaks.perSec) / pw;
    for (let px = 0; px < pw; px++) {
      const a = Math.floor((view.t0 * peaks.perSec) + px * perPx), b = Math.max(a + 1, Math.floor(view.t0 * peaks.perSec + (px + 1) * perPx));
      let lo = 0, hi = 0; for (let i = Math.max(0, a); i < Math.min(peaks.min.length, b); i++) { if (peaks.min[i] < lo) lo = peaks.min[i]; if (peaks.max[i] > hi) hi = peaks.max[i]; }
      const y0 = mid - hi * (mid - 4), y1 = mid - lo * (mid - 4); ctx.fillRect(PAD.l + px, y0, 1, Math.max(1, y1 - y0));
    }
    ctx.globalAlpha = 1; ctx.strokeStyle = C.axis; ctx.strokeRect(PAD.l + 0.5, 0.5, pw, hh - 1);
    ctx.fillStyle = C.muted; ctx.font = '10px system-ui'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText(props.label, PAD.l - 6, mid);
    for (const p of props.playheads ?? []) { if (p.t < view.t0 || p.t > view.t1) continue; ctx.strokeStyle = p.color; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x(p.t), 0); ctx.lineTo(x(p.t), hh); ctx.stroke(); }
  }, [props.view, props.peaks, props.selection, props.playheads, props.bands]);
  const handlers = useTimeInteraction(ref, width, props);
  return <canvas ref={ref} className="chart" style={{ height: h, cursor: props.tool === 'select' ? 'crosshair' : 'grab', touchAction: 'pan-y' }} role="img" aria-label={`${props.label} waveform`} {...handlers} />;
}

/** Lowest frequency shown on the note scale (A1). */
export const NOTE_SCALE_LO = 55;
const NOTE_ROWS = 480;

/**
 * Rows of the note-scale (log-frequency) view: each row covers an equal step in pitch, so the rows line up with notes.
 * A row narrower than one FFT bin is read by linear interpolation between bins (low notes stay soft: the bins there are
 * wider than a semitone); a wider row takes its loudest bin, so harmonics stay visible as thin lines.
 */
function noteRows(binHz: number, nBins: number, hiHz: number, rows = NOTE_ROWS) {
  const lo = Math.log(NOTE_SCALE_LO), span = Math.log(hiHz) - lo;
  const fAt = (r: number) => Math.exp(lo + span * (1 - r / rows)); // r = 0 is the top edge
  const a = new Int32Array(rows), b = new Int32Array(rows), w = new Float32Array(rows);
  for (let r = 0; r < rows; r++) {
    const top = fAt(r) / binHz, bottom = fAt(r + 1) / binHz, mid = fAt(r + 0.5) / binHz;
    if (top - bottom < 1) { const i = Math.min(nBins - 2, Math.floor(mid)); a[r] = i; b[r] = -1; w[r] = Math.min(1, Math.max(0, mid - i)); }
    else { a[r] = Math.max(0, Math.ceil(bottom)); b[r] = Math.min(nBins - 1, Math.floor(top)); }
  }
  return { rows, a, b, w };
}

/** Spectrogram rendered from 8-bit dB data via tiled offscreen canvases (avoids huge-canvas limits). */
export function Spectrogram(props: TimeProps & { spec: Spec; maxHz: number; height?: number; playheads?: { t: number; color: string }[]; label: string; overlayF0?: { values: Float32Array; hop: number; color: string }; noteScale?: boolean; a4?: number }) {
  const h = props.height ?? 180; const tiles = useRef<{ key: string; list: HTMLCanvasElement[] } | null>(null);
  const { spec, maxHz } = props; const bins = Math.min(spec.bins, Math.ceil(maxHz / spec.binHz)); const notes = !!props.noteScale;
  const key = `${spec.frames}-${bins}-${spec.data.length}-${notes ? 'notes' : 'hz'}`;
  if (!tiles.current || tiles.current.key !== key) {
    const list: HTMLCanvasElement[] = []; const TW = 2048;
    const map = notes ? noteRows(spec.binHz, spec.bins, bins * spec.binHz) : null; const H = map ? map.rows : bins;
    for (let f0 = 0; f0 < spec.frames; f0 += TW) {
      const tw = Math.min(TW, spec.frames - f0); const cv = document.createElement('canvas'); cv.width = tw; cv.height = H;
      const cx = cv.getContext('2d')!; const img = cx.createImageData(tw, H);
      for (let f = 0; f < tw; f++) {
        const row = (f0 + f) * spec.bins;
        for (let r = 0; r < H; r++) {
          let v: number;
          if (!map) v = spec.data[row + (bins - 1 - r)];
          else if (map.b[r] < 0) { const i = map.a[r]; v = Math.round(spec.data[row + i] * (1 - map.w[r]) + spec.data[row + i + 1] * map.w[r]); }
          else { v = 0; for (let k = map.a[r]; k <= map.b[r]; k++) if (spec.data[row + k] > v) v = spec.data[row + k]; }
          const o = (r * tw + f) * 4;
          img.data[o] = SPEC_LUT[v * 3]; img.data[o + 1] = SPEC_LUT[v * 3 + 1]; img.data[o + 2] = SPEC_LUT[v * 3 + 2]; img.data[o + 3] = 255;
        }
      }
      cx.putImageData(img, 0, 0); list.push(cv);
    }
    tiles.current = { key, list };
  }
  const { ref, width } = useCanvas(h, (ctx, w, hh) => {
    const { view } = props; const pw = w - PAD.l - PAD.r, ph = hh - PAD.t - PAD.b;
    const x = (t: number) => PAD.l + ((t - view.t0) / (view.t1 - view.t0)) * pw;
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, w, hh);
    ctx.save(); ctx.beginPath(); ctx.rect(PAD.l, PAD.t, pw, ph); ctx.clip(); ctx.imageSmoothingEnabled = true;
    tiles.current!.list.forEach((cv, k) => {
      const ta = (k * 2048 - 0.5) * spec.hopSec, tb = ta + cv.width * spec.hopSec; if (tb < view.t0 || ta > view.t1) return;
      ctx.drawImage(cv, x(ta), PAD.t, x(tb) - x(ta), ph);
    });
    const topHz = bins * spec.binHz, logSpan = Math.log(topHz / NOTE_SCALE_LO);
    const yHz = notes ? (hz: number) => PAD.t + ph - (Math.log(Math.max(1, hz) / NOTE_SCALE_LO) / logSpan) * ph : (hz: number) => PAD.t + ph - (hz / topHz) * ph;
    const a4 = props.a4 ?? 440, cHz = (oct: number) => a4 * 2 ** ((12 * (oct + 1) - 69) / 12); // C of each octave
    if (notes) { // a guide line at every C, so harmonics and the pitch line can be read as notes
      ctx.lineWidth = 1; ctx.setLineDash([2, 4]); ctx.strokeStyle = rgba(TH.shadow, 0.4);
      for (let o = 1; o <= 8; o++) { const hz = cHz(o); if (hz < NOTE_SCALE_LO || hz > topHz) continue; const yy = Math.round(yHz(hz)) + 0.5; ctx.beginPath(); ctx.moveTo(PAD.l, yy); ctx.lineTo(PAD.l + pw, yy); ctx.stroke(); }
      ctx.setLineDash([]);
    }
    if (props.overlayF0) {
      const o = props.overlayF0; ctx.strokeStyle = o.color; ctx.lineWidth = 1.5; ctx.beginPath(); let pen = false;
      const a = Math.max(0, Math.floor(view.t0 / o.hop)), b = Math.min(o.values.length - 1, Math.ceil(view.t1 / o.hop));
      for (let i = a; i <= b; i++) { const v = o.values[i]; if (!Number.isFinite(v)) { pen = false; continue; } const px = x(i * o.hop), py = yHz(v); if (!pen) { ctx.moveTo(px, py); pen = true; } else ctx.lineTo(px, py); }
      ctx.stroke();
    }
    if (props.selection) { ctx.fillStyle = C.sel; ctx.fillRect(x(props.selection.t0), PAD.t, x(props.selection.t1) - x(props.selection.t0), ph); }
    for (const p of props.playheads ?? []) { ctx.strokeStyle = p.color; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x(p.t), PAD.t); ctx.lineTo(x(p.t), PAD.t + ph); ctx.stroke(); }
    ctx.restore();
    ctx.font = '10px system-ui'; ctx.textBaseline = 'middle';
    ctx.fillStyle = C.muted; ctx.textAlign = 'right';
    if (notes) { for (let o = 1; o <= 8; o++) { const hz = cHz(o); if (hz < NOTE_SCALE_LO || hz > topHz) continue; ctx.fillText(`C${o}`, PAD.l - 6, yHz(hz)); } }
    else { const step = topHz > 5000 ? 2000 : topHz > 2500 ? 1000 : 500; for (let hz = 0; hz <= topHz; hz += step) ctx.fillText(hz >= 1000 ? `${hz / 1000}k` : `${hz}`, PAD.l - 6, yHz(hz)); }
    const st = niceTimeStep(view.t1 - view.t0, pw); ctx.textAlign = 'center';
    for (let t = Math.ceil(view.t0 / st) * st; t <= view.t1; t += st) ctx.fillText(fmtTime(t), x(t), hh - PAD.b / 2);
    ctx.save(); ctx.translate(11, PAD.t + ph / 2); ctx.rotate(-Math.PI / 2); ctx.textAlign = 'center'; ctx.fillText(`${props.label} · ${notes ? 'notes' : 'Hz'}`, 0, 0); ctx.restore();
    ctx.strokeStyle = C.axis; ctx.strokeRect(PAD.l + 0.5, PAD.t + 0.5, pw, ph);
  }, [props.view, props.selection, props.playheads, key, maxHz, props.overlayF0, props.a4]);
  const handlers = useTimeInteraction(ref, width, props);
  return <canvas ref={ref} className="chart" style={{ height: h, cursor: props.tool === 'select' ? 'crosshair' : 'grab', touchAction: 'pan-y' }} role="img" aria-label={`${props.label} spectrogram`} {...handlers} />;
}

/** Notes as blocks on a time × pitch grid; click a block to hear it. */
export function NoteTimeline(props: TimeProps & { notes: NoteEvent[]; color: string; height?: number; onPlayNote: (n: NoteEvent) => void; playheads?: { t: number; color: string }[] }) {
  const h = props.height ?? 120; const hits = useRef<{ x0: number; x1: number; y0: number; y1: number; n: NoteEvent }[]>([]);
  const midis = props.notes.map(n => n.midi); const lo = Math.floor(Math.min(...midis, 60)) - 1, hi = Math.ceil(Math.max(...midis, 61)) + 1;
  const { ref, width } = useCanvas(h, (ctx, w, hh) => {
    const { view } = props; const pw = w - PAD.l - PAD.r, ph = hh - PAD.t - PAD.b; const x = (t: number) => PAD.l + ((t - view.t0) / (view.t1 - view.t0)) * pw;
    const y = (m: number) => PAD.t + ph - ((m - lo) / (hi - lo)) * ph;
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, w, hh); ctx.font = '10px system-ui'; ctx.textBaseline = 'middle';
    const every = Math.max(1, Math.ceil(12 / (ph / (hi - lo)))); for (let m = Math.ceil(lo); m <= hi; m++) { if ((m - Math.ceil(lo)) % every !== 0) continue; ctx.strokeStyle = C.grid; ctx.beginPath(); ctx.moveTo(PAD.l, y(m)); ctx.lineTo(PAD.l + pw, y(m)); ctx.stroke(); ctx.fillStyle = C.muted; ctx.textAlign = 'right'; const names = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']; ctx.fillText(`${names[m % 12]}${Math.floor(m / 12) - 1}`, PAD.l - 6, y(m)); }
    hits.current = [];
    for (const n of props.notes) {
      if (n.end < view.t0 || n.start > view.t1) continue;
      const x0 = x(n.start), x1 = x(n.end), yy = y(n.midi), bh = Math.max(8, ph / (hi - lo) * 0.9);
      ctx.fillStyle = props.color; ctx.globalAlpha = 0.25 + 0.6 * n.conf; ctx.fillRect(x0, yy - bh / 2, Math.max(2, x1 - x0), bh); ctx.globalAlpha = 1;
      if (x1 - x0 > 26) { ctx.fillStyle = TH.canvas; ctx.textAlign = 'left'; ctx.fillText(`${n.name}${n.octave}`, x0 + 3, yy); }
      hits.current.push({ x0, x1, y0: yy - bh / 2, y1: yy + bh / 2, n });
    }
    for (const p of props.playheads ?? []) { if (p.t < view.t0 || p.t > view.t1) continue; ctx.strokeStyle = p.color; ctx.beginPath(); ctx.moveTo(x(p.t), PAD.t); ctx.lineTo(x(p.t), PAD.t + ph); ctx.stroke(); }
    ctx.strokeStyle = C.axis; ctx.strokeRect(PAD.l + 0.5, PAD.t + 0.5, pw, ph);
  }, [props.view, props.notes, props.playheads]);
  const base = useTimeInteraction(ref, width, { ...props, onSeek: undefined });
  return <canvas ref={ref} className="chart" style={{ height: h, cursor: 'pointer', touchAction: 'pan-y' }} role="img" aria-label="Musical note timeline"
    {...base}
    onPointerUp={e => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); const px = e.clientX - r.left, py = e.clientY - r.top; const hit = hits.current.find(q => px >= q.x0 - 2 && px <= q.x1 + 2 && py >= q.y0 - 3 && py <= q.y1 + 3); base.onPointerUp(e); if (hit) props.onPlayNote(hit.n); }} />;
}

/** Small SVG bar chart. */
export function Bars({ data, color = C.ref, height = 120, unit = '', ariaLabel }: { data: { label: string; value: number }[]; color?: string; height?: number; unit?: string; ariaLabel: string }) {
  const max = Math.max(1e-9, ...data.map(d => d.value)); const bw = 100 / Math.max(1, data.length);
  return (
    <svg viewBox={`0 0 100 ${height / 3}`} preserveAspectRatio="none" style={{ width: '100%', height }} role="img" aria-label={ariaLabel}>
      {data.map((d, i) => { const hh = (d.value / max) * (height / 3 - 6); return <g key={i}><rect x={i * bw + bw * 0.12} y={height / 3 - 5 - hh} width={bw * 0.76} height={hh} fill={color} rx={0.4}><title>{`${d.label}: ${d.value.toFixed(1)}${unit}`}</title></rect></g>; })}
    </svg>
  );
}

/** Live oscilloscope. */
export function Scope({ wave, height = 70 }: { wave: Float32Array | null; height?: number }) {
  const { ref } = useCanvas(height, (ctx, w, h) => {
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, w, h); ctx.strokeStyle = C.grid; ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
    if (!wave) return; ctx.strokeStyle = C.user; ctx.lineWidth = 1.3; ctx.beginPath();
    for (let i = 0; i < wave.length; i++) { const x = (i / (wave.length - 1)) * w, y = h / 2 - wave[i] * (h / 2 - 3) * 1.5; if (i) ctx.lineTo(x, Math.max(1, Math.min(h - 1, y))); else ctx.moveTo(x, y); }
    ctx.stroke();
  }, [wave]);
  return <canvas ref={ref} className="chart" style={{ height }} role="img" aria-label="Live waveform" />;
}

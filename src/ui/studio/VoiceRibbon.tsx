import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { T as TH, rgba, onTheme } from '../theme';
import { ALL_LAYERS, ChartLayers } from './layers';
import type { VoiceTrack, Hold, Register, NoteBlock } from '../../dsp/track';
import { pitchProfile, registerOf, noteOffset, onPitch } from '../../dsp/track';
import type { Insight, InsightKind, PhraseVerdict } from '../../dsp/insights';
import { clock } from '../../dsp/insights';
import { describeHz } from '../../dsp/notes';

/** The user's voice on the reference timeline. `semis` are relative to `baseHz`; `relative` = drawn in the user's own register. */
export interface UserLayer { times: ArrayLike<number>; semis: ArrayLike<number>; energy?: ArrayLike<number>; baseHz?: number; relative?: boolean; }
export interface Span { t0: number; t1: number; }

export interface RibbonProps {
  track: VoiceTrack; phrases: { start: number; end: number }[];
  getUser: () => UserLayer | null;                         // read every frame (live-safe, no React re-render)
  getPlayheads: () => { ref: number | null; user: number | null };
  getFollow: () => number | null;                           // time the view should keep in sight
  active: boolean;                                          // playing / recording: render at full rate
  recording?: boolean;                                      // show the live "you" pitch tag at the end of the user's line
  markers: Insight[]; activeMarker: string | null; onMarker: (id: string | null, x: number) => void;
  selection: Span | null; onSelect: (s: Span | null) => void; onSeek: (t: number) => void;
  section: Span | null; height?: number; showDeviation?: boolean; a4?: number;
  verdicts?: PhraseVerdict[] | null;                        // after a take: how each phrase went, shown on the phrase lane
  layers?: ChartLayers;                                     // which overlays to draw (hover card, current note, note boxes…); all by default
}

// Colour tables, rebuilt from the live theme (src/ui/theme.ts) whenever it changes.
export const MARK_COLOR = {} as Record<InsightKind, string>;
const COL = {} as Record<'grid' | 'text' | 'faint' | 'ink' | 'cream' | 'good' | 'ref' | 'refBand' | 'refGlow' | 'refLow' | 'refText' | 'user' | 'userBand' | 'userGlow' | 'userLow' | 'userText' | 'higher' | 'lower' | 'match' | 'lowText', string>;
export const REG = {} as Record<Register, { fill: string; line: string; text: string; band: string; name: string }>;
function buildColours() {
  // marker groups stay apart for colour-blind readers in every theme (each marker also carries its name)
  Object.assign(MARK_COLOR, { match: TH.mMatch, higher: TH.mHigher, lower: TH.mLower, transition: TH.mTransition, sustained: TH.mSustained, phrase: TH.mPhrase, noisy: TH.mNoisy });
  Object.assign(COL, {
    grid: rgba(TH.inkSoft, 0.07), text: rgba(TH.inkSoft, 0.62), faint: rgba(TH.inkSoft, 0.42), ink: TH.ink, cream: TH.canvas, good: TH.good,
    ref: TH.ref, refBand: rgba(TH.refSoft, 0.34), refGlow: rgba(TH.ref, 0.07), refLow: rgba(TH.ref, 0.42), refText: TH.refText,
    user: TH.user, userBand: rgba(TH.userBand, 0.24), userGlow: rgba(TH.user, 0.09), userLow: rgba(TH.user, 0.5), userText: TH.userText,
    higher: rgba(TH.user, 0.15), lower: rgba(TH.lo, 0.17), match: rgba(TH.refSoft, 0.3), lowText: TH.loLine,
  });
  // high voice warm, middle the reciter's soft colour, low voice cool
  Object.assign(REG, {
    high: { fill: rgba(TH.hi, 0.2), line: rgba(TH.hiLine, 0.75), text: TH.hiText, band: rgba(TH.hi, 0.075), name: 'High voice' },
    middle: { fill: rgba(TH.refSoft, 0.2), line: rgba(TH.ref, 0.6), text: TH.midText, band: 'rgba(0,0,0,0)', name: 'Middle voice' },
    low: { fill: rgba(TH.lo, 0.2), line: rgba(TH.loLine, 0.75), text: TH.loText, band: rgba(TH.lo, 0.085), name: 'Low voice' },
  });
}
buildColours(); onTheme(buildColours);
const FONT = 'ui-sans-serif, -apple-system, system-ui, sans-serif';
const LANE_T = 30;

/** Canvas regions, shared by drawing and hit-testing. Wide charts get a right gutter for the pitch profile; a hidden
 *  loudness lane or profile gives its space to the plot. */
export function ribbonLayout(w: number, h: number, layers: ChartLayers = ALL_LAYERS) {
  const wide = w >= 640; const PL = wide ? 60 : 44, PR = wide && layers.profile ? 116 : 14;
  const ty = h - 11, py = h - 40, iy1 = py - 10, iy0 = layers.loudness ? iy1 - (wide ? 36 : 26) : iy1, bot = layers.loudness ? iy0 - 18 : iy1 - 8, top = LANE_T + 12;
  return { wide, PL, PR, plotR: w - PR, top, bot, iy0, iy1, py, ty };
}

export function VoiceRibbon(p: RibbonProps) {
  const wrap = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null), mini = useRef<HTMLCanvasElement>(null);
  const props = useRef(p); props.current = p;
  const [w, setW] = useState(800); const h = p.height ?? 420;
  const dur = p.track.duration; const defSpan = () => (dur > 16 ? 12 : dur); // a 12 s window: notes get room and the view scrolls with the voice
  const span = useRef(defSpan()); const [spanS, setSpanS] = useState(span.current); const zoomed = spanS < dur - 1e-3;
  const view = useRef<Span>({ t0: 0, t1: span.current }); const manualUntil = useRef(0);
  const drag = useRef<{ x: number; t: number; moved: boolean; y: number } | null>(null); const preview = useRef<Span | null>(null);
  const hover = useRef<Hover | null>(null); const hits = useRef<Hits>({ m: [], ph: [] }); const cache = useRef<ProfCache>({ src: null, n: -1, lo: 0, hi: 0, prof: null, ylo: NaN, yhi: NaN, at: 0 });

  useLayoutEffect(() => { const el = wrap.current!; const ro = new ResizeObserver(() => setW(Math.max(280, el.clientWidth))); ro.observe(el); setW(Math.max(280, el.clientWidth)); return () => ro.disconnect(); }, []);
  const setView = (t0: number) => { const s = span.current; t0 = Math.max(0, Math.min(dur - s, t0)); view.current = { t0, t1: t0 + s }; };
  const zoomTo = (s: number, anchor: number, frac?: number) => {
    s = Math.max(Math.min(dur, 1.5), Math.min(dur, s)); const v = view.current; const f = frac ?? (anchor - v.t0) / (v.t1 - v.t0);
    span.current = s; setSpanS(s); setView(anchor - f * s); manualUntil.current = performance.now() + 4000;
  };
  const anchor = () => { const v = view.current, P = props.current; const ph = P.getPlayheads().ref; if (ph != null && ph >= v.t0 && ph <= v.t1) return ph; if (P.selection) return (P.selection.t0 + P.selection.t1) / 2; return (v.t0 + v.t1) / 2; };
  useEffect(() => { span.current = defSpan(); setSpanS(span.current); view.current = { t0: 0, t1: span.current }; }, [p.track]); // eslint-disable-line react-hooks/exhaustive-deps
  // bring the selection / practice section into view
  useEffect(() => {
    const s = p.selection ?? p.section; if (!s || span.current >= dur - 1e-3) return; const v = view.current; if (s.t0 >= v.t0 && s.t1 <= v.t1) return;
    if (s.t1 - s.t0 > span.current) zoomTo((s.t1 - s.t0) * 1.15, (s.t0 + s.t1) / 2, 0.5); else setView((s.t0 + s.t1) / 2 - span.current / 2);
  }, [p.selection, p.section]); // eslint-disable-line react-hooks/exhaustive-deps

  // ⌘/Ctrl + scroll (and trackpad pinch) zooms around the pointer; sideways scroll pans. Plain vertical scroll is left to the page.
  useEffect(() => {
    const el = cv.current!;
    const onWheel = (e: WheelEvent) => {
      const r = el.getBoundingClientRect(); const L = ribbonLayout(r.width, h, props.current.layers); const v = view.current;
      const tx = v.t0 + ((e.clientX - r.left - L.PL) / (L.plotR - L.PL)) * (v.t1 - v.t0);
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoomTo(span.current * Math.exp(Math.max(-0.5, Math.min(0.5, e.deltaY * 0.01))), Math.max(0, Math.min(dur, tx))); return; }
      const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey; if (!sideways || span.current >= dur - 1e-3) return;
      e.preventDefault(); const d = e.deltaX || e.deltaY; setView(v.t0 + (d / (L.plotR - L.PL)) * span.current); manualUntil.current = performance.now() + 4000;
    };
    el.addEventListener('wheel', onWheel, { passive: false }); return () => el.removeEventListener('wheel', onWheel);
  }, [h, dur]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let raf = 0, last = 0, lastFollow = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (!props.current.active && now - last < 66) return; last = now;
      const P = props.current; const s = span.current; const z = s < dur - 1e-3;
      // while playing or recording, the view glides so the current moment stays a third of the way in
      const f = P.getFollow();
      if (z && f != null && performance.now() > manualUntil.current) { const v = view.current; const d = f - s * 0.33 - v.t0; setView(Math.abs(d) > s * 0.8 ? f - s * 0.33 : v.t0 + d * Math.min(1, (now - lastFollow) / 160)); }
      lastFollow = now;
      draw(cv.current, w, h, P, view.current, now, preview.current, hover.current, hits.current, cache.current);
      if (z) drawMini(mini.current, w, h, P, view.current);
    };
    raf = requestAnimationFrame(loop); return () => cancelAnimationFrame(raf);
  }, [w, h, dur]); // eslint-disable-line react-hooks/exhaustive-deps

  const L = ribbonLayout(w, h, p.layers);
  const tAt = (x: number) => { const v = view.current; return Math.max(0, Math.min(dur, v.t0 + ((x - L.PL) / (L.plotR - L.PL)) * (v.t1 - v.t0))); };
  const local = (e: React.PointerEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const hitMarker = (x: number, y: number) => (y < LANE_T + 4 ? hits.current.m.find(m => Math.abs(m.x - x) < 12) : undefined);
  const hitPhrase = (x: number, y: number) => (y > L.py - 5 && y < L.py + 19 ? hits.current.ph.find(q => x >= q.x0 - 3 && x <= q.x1 + 3) : undefined);
  const miniSeek = (e: React.PointerEvent) => { const r = e.currentTarget.getBoundingClientRect(); setView(((e.clientX - r.left - L.PL) / (L.plotR - L.PL)) * dur - span.current / 2); manualUntil.current = performance.now() + 4000; };

  return (
    <div className="ribbon" ref={wrap}>
      <canvas ref={cv} style={{ height: h }} data-testid="voice-ribbon" role="img"
        aria-label="Pitch over time in Hz: the reference reciter's voice, with your voice overlaid, the reciter's resting pitches, a loudness lane and numbered phrases"
        onPointerDown={e => { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); const { x, y } = local(e); drag.current = { x, y, t: tAt(x), moved: false }; }}
        onPointerMove={e => {
          const { x, y } = local(e); hover.current = { x, y, mouse: e.pointerType === 'mouse' }; const d = drag.current;
          (e.currentTarget as HTMLElement).style.cursor = hitMarker(x, y) || hitPhrase(x, y) ? 'pointer' : 'crosshair';
          if (!d) return; if (Math.abs(x - d.x) > 5) d.moved = true; if (d.moved && d.y > LANE_T) { const t = tAt(x); preview.current = { t0: Math.min(d.t, t), t1: Math.max(d.t, t) }; }
        }}
        onPointerLeave={() => { hover.current = null; }}
        onPointerUp={e => {
          const { x, y } = local(e); const d = drag.current; drag.current = null; const pv = preview.current; preview.current = null;
          if (d?.moved && pv) { if (pv.t1 - pv.t0 >= 0.25) props.current.onSelect(pv); return; }
          const m = hitMarker(x, y); if (m) return props.current.onMarker(m.id, m.x);
          const ph = hitPhrase(x, y); if (ph) { const q = props.current.phrases[ph.i]; return props.current.onSelect({ t0: q.start, t1: q.end }); }
          props.current.onMarker(null, 0); props.current.onSeek(tAt(x));
        }} />
      <div className="rb-zoom" role="group" aria-label="Zoom the timeline">
        <button onClick={() => zoomTo(span.current / 2, anchor())} disabled={spanS <= Math.min(dur, 1.5) + 1e-3} aria-label="Zoom in" title="Zoom in (⌘/Ctrl + scroll)">+</button>
        <button onClick={() => zoomTo(span.current * 2, anchor())} disabled={!zoomed} aria-label="Zoom out" title="Zoom out">−</button>
        <button onClick={() => zoomTo(dur, 0, 0)} disabled={!zoomed} aria-label="Show the whole recitation" title="Show the whole recitation" className="fit">Fit</button>
      </div>
      {zoomed && <canvas ref={mini} className="ribbon-mini" style={{ height: 34 }} aria-label="Overview of the whole recitation"
        onPointerDown={e => { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); miniSeek(e); drag.current = { x: -1, y: -1, t: 0, moved: true }; }}
        onPointerMove={e => { if (drag.current?.x === -1) miniSeek(e); }}
        onPointerUp={() => { drag.current = null; }} />}
    </div>
  );
}

// --------------------------------------------------------------------------- drawing
interface Hover { x: number; y: number; mouse: boolean; }
interface Hits { m: { x: number; id: string }[]; ph: { x0: number; x1: number; i: number }[]; }
interface ProfCache { src: unknown; n: number; lo: number; hi: number; prof: Float32Array | null; ylo: number; yhi: number; at: number; }
interface Pt { x: number; y: number; e: number; c: number; t: number; }

function pathThrough(ctx: CanvasRenderingContext2D, pts: { x: number; y: number }[]) {
  ctx.moveTo(pts[0].x, pts[0].y);
  if (pts.length === 1) { ctx.lineTo(pts[0].x + 0.5, pts[0].y); return; }
  for (let i = 1; i < pts.length - 1; i++) { const mx = (pts[i].x + pts[i + 1].x) / 2, my = (pts[i].y + pts[i + 1].y) / 2; ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my); }
  const l = pts[pts.length - 1]; ctx.lineTo(l.x, l.y);
}

function runs(pts: (Pt | null)[]): Pt[][] { const out: Pt[][] = []; let cur: Pt[] = []; for (const p of pts) { if (p) cur.push(p); else if (cur.length) { out.push(cur); cur = []; } } if (cur.length) out.push(cur); return out; }

/** A voice line: confident parts as a solid core inside a band whose thickness follows loudness; uncertain parts dashed. */
function drawVoice(ctx: CanvasRenderingContext2D, rs: Pt[][], col: { glow: string; band: string; core: string; low: string }, breathe: number, bandScale = 6) {
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const r of rs) {
    const parts: { low: boolean; pts: Pt[] }[] = []; for (const q of r) { const low = q.c < 0.62; const last = parts[parts.length - 1]; if (!last || last.low !== low) parts.push({ low, pts: last ? [last.pts[last.pts.length - 1], q] : [q] }); else last.pts.push(q); }
    for (const part of parts) {
      if (part.low) { ctx.save(); ctx.setLineDash([2, 5]); ctx.strokeStyle = col.low; ctx.lineWidth = 1.4; ctx.beginPath(); pathThrough(ctx, part.pts); ctx.stroke(); ctx.restore(); continue; }
      ctx.strokeStyle = col.glow; ctx.globalAlpha = 0.9 + 0.1 * breathe; ctx.lineWidth = 12; ctx.beginPath(); pathThrough(ctx, part.pts); ctx.stroke(); ctx.globalAlpha = 1;
      ctx.fillStyle = col.band; ctx.beginPath(); const P = part.pts;
      ctx.moveTo(P[0].x, P[0].y - (0.8 + bandScale * P[0].e));
      for (let i = 1; i < P.length; i++) ctx.lineTo(P[i].x, P[i].y - (0.8 + bandScale * P[i].e));
      for (let i = P.length - 1; i >= 0; i--) ctx.lineTo(P[i].x, P[i].y + (0.8 + bandScale * P[i].e));
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = col.core; ctx.lineWidth = 1.9; ctx.beginPath(); pathThrough(ctx, part.pts); ctx.stroke();
    }
  }
}

/** Short breaks (a consonant or a brief stop: no pitch measured) joined by a faint dotted line, so the melody reads as one line. Nothing is added to the data. */
const JOIN_SEC = 0.16;
function drawJoins(ctx: CanvasRenderingContext2D, rs: Pt[][], color: string, maxGap: number, maxRisePx: number) {
  ctx.save(); ctx.setLineDash([1.5, 3.5]); ctx.lineCap = 'round'; ctx.strokeStyle = color; ctx.lineWidth = 1.4;
  for (let k = 1; k < rs.length; k++) { const a = rs[k - 1][rs[k - 1].length - 1], b = rs[k][0]; if (b.t - a.t > maxGap || Math.abs(b.y - a.y) > maxRisePx) continue; /* leaps stay as gaps */ ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
  ctx.restore();
}

function nearest(times: ArrayLike<number>, t: number): number {
  let lo = 0, hi = times.length - 1; if (hi < 0) return -1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (times[m] < t) lo = m; else hi = m; }
  return Math.abs(times[lo] - t) < Math.abs(times[hi] - t) ? lo : hi;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) { r = Math.min(r, w / 2, h / 2); ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }

/** Text in a rounded pill centred on (cx, cy). Returns its width. */
function pill(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, bg: string, fg: string, opts: { align?: 'center' | 'left' | 'right'; border?: string; font?: string } = {}) {
  ctx.font = opts.font ?? `600 11px ${FONT}`; const tw = ctx.measureText(text).width + 14; const x0 = opts.align === 'left' ? cx : opts.align === 'right' ? cx - tw : cx - tw / 2;
  ctx.fillStyle = bg; roundRect(ctx, x0, cy - 9.5, tw, 19, 9.5); ctx.fill(); if (opts.border) { ctx.strokeStyle = opts.border; ctx.lineWidth = 1; ctx.stroke(); }
  ctx.fillStyle = fg; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, x0 + tw / 2, cy + 0.5); return tw;
}

/** What a gap in the reciter's line is: a brief break between pitched sounds, a sound without pitch, or a pause. */
function breakKind(T: VoiceTrack, i: number) {
  const lim = Math.ceil(JOIN_SEC / T.hop); let a = i, b = i;
  while (a >= 0 && i - a <= lim && !Number.isFinite(T.semis[a])) a--; while (b < T.semis.length && b - i <= lim && !Number.isFinite(T.semis[b])) b++;
  if (a >= 0 && b < T.semis.length && Number.isFinite(T.semis[a]) && Number.isFinite(T.semis[b]) && (b - a) * T.hop <= JOIN_SEC + T.hop) return 'brief break, no pitch (consonant or stop)';
  return T.voiced[i] === 1 ? 'sound without pitch' : 'silence (pause or breath)';
}

const HOLD_MIN = 0.45; // held notes this long get a capsule and a bracket
const wobble = (c: number) => (c < 15 ? 'very steady' : c < 30 ? 'steady' : c < 55 ? 'wavering a little' : 'wavering noticeably');
const holdWord = (hd: Hold) => (hd.vibrato ? 'vibrato' : hd.stdCents < 30 ? 'steady' : '');
const holdDetail = (hd: Hold) => (hd.vibrato ? `vibrato ${hd.vibrato.rateHz.toFixed(1)} Hz, ±${Math.round(hd.vibrato.extentCents)}¢` : `${wobble(hd.stdCents)} (±${Math.round(hd.stdCents)}¢)`);
const semisText = (d: number) => { const n = Math.abs(d).toFixed(1); return `${n} semitone${n === '1.0' ? '' : 's'}`; };
const MINOR: Record<number, number> = { 0.25: 0.05, 0.5: 0.1, 1: 0.2, 2: 0.5, 5: 1, 10: 2, 15: 5, 30: 5, 60: 10, 120: 30 };

const fmtT = (t: number, fine: boolean) => (fine ? `${clock(t)}.${Math.floor((t % 1) * 10 + 1e-6)}` : clock(t));
const noteOf = (hz: number, a4: number) => { const d = describeHz(hz, a4); return `${d.label} ${d.cents >= 0 ? '+' : '−'}${Math.abs(d.cents)}¢`; };

function draw(c: HTMLCanvasElement | null, w: number, h: number, P: RibbonProps, v: Span, now: number, preview: Span | null, hover: Hover | null, hits: Hits, cache: ProfCache) {
  if (!c) return; const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  const ctx = c.getContext('2d')!; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const LY = P.layers ?? ALL_LAYERS; const L = ribbonLayout(w, h, LY); const { PL, plotR, top, bot, iy0, iy1 } = L;
  const T = P.track; const [glo, ghi] = T.range; const U = P.getUser(); const a4 = P.a4 ?? 440;
  // the pitch scale follows the voices in view (eased), so every note gets room; the whole recitation when it is all in view
  { const vals: number[] = []; const s0 = Math.max(0, Math.floor(v.t0 / T.hop)), s1 = Math.min(T.semis.length, Math.ceil(v.t1 / T.hop)); const st = Math.max(1, Math.floor((s1 - s0) / 1500));
    for (let i = s0; i < s1; i += st) if (Number.isFinite(T.semis[i])) vals.push(T.semis[i]);
    if (U && U.times.length) { const a = nearest(U.times, v.t0), b = nearest(U.times, v.t1); const us = Math.max(1, Math.floor((b - a) / 1500)); for (let i = a; i <= b; i += us) if (Number.isFinite(U.semis[i])) vals.push(U.semis[i]); }
    let tlo = Number.isFinite(cache.ylo) ? cache.ylo : glo, thi = Number.isFinite(cache.yhi) ? cache.yhi : ghi;
    if (vals.length >= 20) { vals.sort((p, q) => p - q); const a = vals[Math.floor(0.01 * (vals.length - 1))], b = vals[Math.floor(0.99 * (vals.length - 1))]; const pad = Math.max(2, (b - a) * 0.15); tlo = a - pad; thi = b + pad; if (thi - tlo < 9) { const c = (thi + tlo) / 2; tlo = c - 4.5; thi = c + 4.5; } }
    if (!Number.isFinite(cache.ylo)) { cache.ylo = tlo; cache.yhi = thi; } else { const k = 1 - Math.exp(-Math.min(200, now - cache.at) / 140); cache.ylo += (tlo - cache.ylo) * k; cache.yhi += (thi - cache.yhi) * k; }
    cache.at = now; }
  const lo = cache.ylo, hi = cache.yhi; const breathe = Math.sin(now / 900) * 0.5 + 0.5;
  const x = (t: number) => PL + ((t - v.t0) / (v.t1 - v.t0)) * (plotR - PL);
  const tAt = (px: number) => v.t0 + ((px - PL) / (plotR - PL)) * (v.t1 - v.t0);
  const y = (s: number) => top + ((hi - Math.max(lo - 1, Math.min(hi + 1, s))) / (hi - lo)) * (bot - top);
  const sAtY = (yy: number) => hi - ((yy - top) / (bot - top)) * (hi - lo);
  const hzOf = (s: number) => T.medianHz * 2 ** (s / 12);
  const yHz = (hz: number) => y(12 * Math.log2(hz / T.medianHz));
  const { ref: ph, user: uph } = P.getPlayheads();
  const fine = v.t1 - v.t0 < 8;
  const refAt = (t: number) => { const i = Math.round(t / T.hop); return i >= 0 && i < T.semis.length ? T.semis[i] : NaN; };
  const cross = LY.tooltips && hover && hover.mouse && !preview && hover.x >= PL && hover.x <= plotR && hover.y >= top - 6 && hover.y <= iy1 ? hover : null;
  const holds = T.holds.filter(hd => hd.end - hd.start >= HOLD_MIN && hd.end > v.t0 && hd.start < v.t1);
  const verdictOf = (q: { start: number; end: number }) => { let best: PhraseVerdict | null = null, ov = 0.05; for (const vd of P.verdicts ?? []) { const o = Math.min(q.end, vd.t1) - Math.max(q.start, vd.t0); if (o > ov) { ov = o; best = vd; } } return best; };
  const extremes = (t0: number, t1: number) => { let iMax = -1, iMin = -1; for (let k = Math.max(0, Math.floor(t0 / T.hop)); k <= Math.min(T.semis.length - 1, Math.ceil(t1 / T.hop)); k++) { const s = T.semis[k]; if (!Number.isFinite(s) || T.conf[k] < 0.62) continue; if (iMax < 0 || s > T.semis[iMax]) iMax = k; if (iMin < 0 || s < T.semis[iMin]) iMin = k; } return { iMax, iMin }; };
  const boxes: number[][] = []; // annotation labels claim space so they never overlap
  const claim = (x0: number, y0: number, x1: number, y1: number) => { if (x0 < PL - 2 || x1 > plotR + 2 || y0 < top - 14 || y1 > bot + 8) return false; if (!boxes.every(b => x1 + 4 < b[0] || x0 - 4 > b[2] || y1 + 2 < b[1] || y0 - 2 > b[3])) return false; boxes.push([x0, y0, x1, y1]); return true; };
  const busyY: number[] = []; if (cross && cross.y <= bot) busyY.push(cross.y); if (ph != null && ph >= v.t0 && ph <= v.t1 && Number.isFinite(refAt(ph))) busyY.push(y(refAt(ph)));
  ctx.clearRect(0, 0, w, h); ctx.textBaseline = 'middle';

  // high and low voice: soft bands across the plot, labelled at the left
  if (LY.registers) { const RG = T.registers; const yHi = Math.max(top - 8, Math.min(bot, y(RG.high))), yLo = Math.min(bot + 4, Math.max(top - 8, y(RG.low)));
    ctx.fillStyle = REG.high.band; if (yHi - (top - 8) > 14) ctx.fillRect(PL, top - 8, plotR - PL, yHi - (top - 8));
    ctx.fillStyle = REG.low.band; if (bot + 4 - yLo > 14) ctx.fillRect(PL, yLo, plotR - PL, bot + 4 - yLo);
    ctx.font = `600 9px ${FONT}`; ctx.textAlign = 'left'; (ctx as unknown as { letterSpacing: string }).letterSpacing = '0.8px';
    if (yHi - (top - 8) > 22) { ctx.fillStyle = REG.high.text; ctx.globalAlpha = 0.75; ctx.fillText('HIGH VOICE', PL + 10, yHi - 9); claim(PL + 6, yHi - 16, PL + 84, yHi - 2); }
    if (bot + 4 - yLo > 22) { ctx.fillStyle = REG.low.text; ctx.globalAlpha = 0.75; ctx.fillText('LOW VOICE', PL + 10, yLo + 10); claim(PL + 6, yLo + 3, PL + 80, yLo + 17); }
    ctx.globalAlpha = 1; (ctx as unknown as { letterSpacing: string }).letterSpacing = '0px'; }

  // Hz scale: evenly spaced round values, the finest step that keeps labels apart
  ctx.font = `11px ${FONT}`; ctx.textAlign = 'right';
  const hzLo = hzOf(lo), hzHi = hzOf(hi); let ticks: number[] = [];
  for (const st of [5, 10, 20, 25, 50, 100, 200]) {
    const t: number[] = []; for (let hz = Math.ceil(hzLo / st) * st; hz <= hzHi; hz += st) t.push(hz);
    if (t.length && t.every((hz, k) => k === 0 || yHz(t[k - 1]) - yHz(hz) >= 30)) { ticks = t; break; }
  }
  ctx.strokeStyle = COL.grid; ctx.lineWidth = 1;
  for (const hz of ticks) { const yy = Math.round(yHz(hz)) + 0.5; ctx.beginPath(); ctx.moveTo(PL, yy); ctx.lineTo(plotR, yy); ctx.stroke(); if (busyY.every(b => Math.abs(b - yy) > 13)) { ctx.fillStyle = COL.text; ctx.fillText(String(hz), PL - 12, yy); } }
  if (ticks.length) { ctx.fillStyle = COL.faint; ctx.fillText('Hz', PL - 12, 14); }

  // the reciter's resting pitches: dashed guides (the most-used one, "home", a little stronger)
  for (const l of T.levels) {
    if (l.semis < lo || l.semis > hi) continue; const yy = Math.round(y(l.semis)) + 0.5;
    ctx.strokeStyle = l.home ? rgba(TH.ref, 0.42) : rgba(TH.ref, 0.24); ctx.setLineDash(l.home ? [6, 4] : [2, 4]); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(PL, yy); ctx.lineTo(plotR, yy); ctx.stroke();
  }
  ctx.setLineDash([]);

  // everything on the timeline is clipped to the plot
  ctx.save(); ctx.beginPath(); ctx.rect(PL - 6, 0, plotR - PL + 12, h); ctx.clip();

  const curPh = ph != null ? P.phrases.findIndex(q => ph >= q.start && ph <= q.end) : -1;
  if (curPh >= 0 && LY.current) { const q = P.phrases[curPh]; ctx.fillStyle = rgba(TH.ref, 0.035); ctx.fillRect(x(q.start), top - 8, x(q.end) - x(q.start), bot - top + 16); }
  const sel = preview ?? P.selection;
  if (sel) { const g = ctx.createLinearGradient(0, top, 0, bot); g.addColorStop(0, rgba(TH.sel, TH.selA1)); g.addColorStop(1, rgba(TH.sel, TH.selA2)); ctx.fillStyle = g; ctx.fillRect(x(sel.t0), top - 8, x(sel.t1) - x(sel.t0), iy1 - top + 8); ctx.strokeStyle = rgba(TH.ref, 0.35); for (const t of [sel.t0, sel.t1]) { ctx.beginPath(); ctx.moveTo(Math.round(x(t)) + 0.5, top - 8); ctx.lineTo(Math.round(x(t)) + 0.5, iy1); ctx.stroke(); } }

  // reference points
  const fpp = (v.t1 - v.t0) / T.hop / (plotR - PL);
  const i0 = Math.max(0, Math.floor(v.t0 / T.hop) - 2), i1 = Math.min(T.semis.length - 1, Math.ceil(v.t1 / T.hop) + 2); const step = Math.max(1, Math.floor(fpp * 1.5));
  const rpts: (Pt | null)[] = [];
  for (let i = i0; i <= i1; i += step) { const s = T.semis[i]; rpts.push(Number.isFinite(s) ? { x: x(i * T.hop), y: y(s), e: T.energy[i], c: T.conf[i], t: i * T.hop } : null); }
  const refRuns = runs(rpts);

  // user points
  let userRuns: Pt[][] = []; const hasUser = !!(U && U.times.length);
  const userAt = (t: number) => { if (!U || !hasUser) return { s: NaN, i: -1 }; const i = nearest(U.times, t); return { s: i >= 0 && Math.abs(U.times[i] - t) < 0.08 ? U.semis[i] : NaN, i }; };
  if (U && hasUser) {
    const pts: (Pt | null)[] = []; let lastT = -1;
    const a = Math.max(0, nearest(U.times, v.t0 - 0.2)), b = Math.min(U.times.length - 1, nearest(U.times, v.t1 + 0.2) + 1); const ustep = Math.max(1, Math.floor(((b - a) / (plotR - PL)) * 1.2));
    for (let i = a; i <= b; i += ustep) { const t = U.times[i], s = U.semis[i]; if (!Number.isFinite(s) || t - lastT > 0.08) pts.push(null); if (Number.isFinite(s)) { pts.push({ x: x(t), y: y(s), e: U.energy ? U.energy[i] : 0.5, c: 1, t }); lastT = t; } }
    userRuns = runs(pts);
    if (P.showDeviation !== false && LY.compare) { // higher / lower fills and a sage glow where the voices agree
      ctx.save(); ctx.lineCap = 'round'; const matchPath: Pt[][] = [];
      for (const r of userRuns) {
        let cur: Pt[] = [];
        for (let k = 1; k < r.length; k++) {
          const p0 = r[k - 1], p1 = r[k]; const r0 = refAt(p0.t), r1 = refAt(p1.t); if (!Number.isFinite(r0) || !Number.isFinite(r1)) { if (cur.length) { matchPath.push(cur); cur = []; } continue; }
          const ry0 = y(r0), ry1 = y(r1); const d = ((p0.y + p1.y) - (ry0 + ry1)) / 2 / ((bot - top) / (hi - lo));
          if (Math.abs(d) < 0.45) { cur.push({ ...p0, y: ry0 }, { ...p1, y: ry1 }); continue; }
          if (cur.length) { matchPath.push(cur); cur = []; }
          if (Math.abs(d) > 0.8) { ctx.fillStyle = d < 0 ? COL.higher : COL.lower; ctx.beginPath(); ctx.moveTo(p0.x, ry0); ctx.lineTo(p1.x, ry1); ctx.lineTo(p1.x, p1.y); ctx.lineTo(p0.x, p0.y); ctx.closePath(); ctx.fill(); }
        }
        if (cur.length) matchPath.push(cur);
      }
      ctx.strokeStyle = COL.match; ctx.lineWidth = 10; for (const m of matchPath) { ctx.beginPath(); pathThrough(ctx, m); ctx.stroke(); }
      ctx.restore();
    }
  }

  // every note as a block at its pitch, coloured by voice register; with a take, outlined by how it was sung
  const pxSemi = (bot - top) / (hi - lo); const hb = Math.max(11, Math.min(20, pxSemi * 0.85));
  const lastUserT = U && hasUser ? U.times[U.times.length - 1] : -1;
  const noteView = (nb: NoteBlock) => ({ nb, a: x(nb.start), b: x(nb.end), yy: y(nb.semis), reg: registerOf(nb.semis, T.registers), off: null as number | null });
  const noteViews = !LY.notes ? [] : T.notes.filter(nb => nb.end > v.t0 && nb.start < v.t1 && x(nb.end) - x(nb.start) >= 2).map(nb => {
    const off = U && hasUser && (!P.recording || lastUserT >= nb.end) ? noteOffset(nb, U.times, U.semis) : null;
    return { nb, a: x(nb.start), b: x(nb.end), yy: y(nb.semis), reg: registerOf(nb.semis, T.registers), off };
  });
  const nowT = ph ?? uph ?? (P.recording && lastUserT >= 0 ? lastUserT : null); // the moment being heard (or sung)
  const nowNb = nowT != null ? T.notes.find(nb => nowT >= nb.start && nowT <= nb.end) : undefined;
  const activeN = nowNb ? noteViews.find(n => n.nb === nowNb) ?? noteView(nowNb) : undefined;
  const lit = LY.current && !!activeN; // the current-note highlight and tag
  for (const n of noteViews) {
    const c = REG[n.reg]; ctx.fillStyle = rgba(TH.canvas, 0.9); roundRect(ctx, n.a, n.yy - hb / 2, n.b - n.a, hb, Math.min(hb / 2, 5)); ctx.fill(); ctx.fillStyle = c.fill; ctx.fill();
    const judged = n.off != null; const ok = judged && onPitch(n.off!);
    ctx.strokeStyle = !judged ? c.line : ok ? rgba(TH.goodLine, 0.9) : n.off! > 0 ? rgba(TH.user, 0.9) : rgba(TH.loLine, 0.9); ctx.lineWidth = judged ? 1.5 : 1;
    roundRect(ctx, n.a + 0.5, n.yy - hb / 2 + 0.5, Math.max(1, n.b - n.a - 1), hb - 1, Math.min(hb / 2, 5)); ctx.stroke();
  }
  if (lit && LY.notes && activeN && nowT != null) { // the note sounding now: lit, filled up to the moment like a karaoke bar
    const n = activeN, c = REG[n.reg], r = Math.min(hb / 2, 5);
    ctx.save(); ctx.shadowColor = c.line; ctx.shadowBlur = 16; ctx.fillStyle = c.fill.replace(/[\d.]+\)$/, '0.32)'); roundRect(ctx, n.a, n.yy - hb / 2, n.b - n.a, hb, r); ctx.fill(); ctx.restore();
    ctx.save(); roundRect(ctx, n.a, n.yy - hb / 2, n.b - n.a, hb, r); ctx.clip(); ctx.fillStyle = c.line.replace(/[\d.]+\)$/, '0.42)'); ctx.fillRect(n.a, n.yy - hb / 2, Math.max(0, x(nowT) - n.a), hb); ctx.restore();
    ctx.strokeStyle = COL.ink; ctx.lineWidth = 1.8; roundRect(ctx, n.a + 0.5, n.yy - hb / 2 + 0.5, Math.max(1, n.b - n.a - 1), hb - 1, r); ctx.stroke();
  }

  const fiveSemis = (5 * (bot - top)) / (hi - lo); // only steps of up to 5 semitones are joined
  drawJoins(ctx, refRuns, rgba(TH.ref, 0.5), JOIN_SEC + step * T.hop, fiveSemis);
  if (userRuns.length) drawJoins(ctx, userRuns, rgba(TH.user, 0.55), JOIN_SEC, fiveSemis);

  // reference voice (the part still to come is quieter while listening)
  const refCol = { glow: COL.refGlow, band: COL.refBand, core: COL.ref, low: COL.refLow }; const bandS = noteViews.length ? 3.5 : 6; // a slimmer loudness band lets the note boxes read
  if (ph != null && !hasUser) {
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, x(ph), h); ctx.clip(); drawVoice(ctx, refRuns, refCol, breathe, bandS); ctx.restore();
    ctx.save(); ctx.beginPath(); ctx.rect(x(ph), 0, w, h); ctx.clip(); ctx.globalAlpha = 0.5; drawVoice(ctx, refRuns, refCol, breathe, bandS); ctx.restore();
  } else { ctx.save(); drawVoice(ctx, refRuns, refCol, breathe, hasUser ? bandS + 1.5 : bandS); ctx.restore(); }
  if (userRuns.length) { // the user's line, with a fine reciter thread on top so the two read as one braid where they agree
    drawVoice(ctx, userRuns, { glow: COL.userGlow, band: COL.userBand, core: COL.user, low: COL.userLow }, breathe, 2.2);
    ctx.save(); ctx.globalAlpha = 0.7; ctx.strokeStyle = COL.ref; ctx.lineWidth = 1.2; ctx.lineCap = 'round';
    for (const r of refRuns) { ctx.beginPath(); pathThrough(ctx, r); ctx.stroke(); } ctx.restore();
  }

  // held notes (elongations): a bracket with the held length and how steady it was, when there is room for it
  ctx.font = `10px ${FONT}`; ctx.textAlign = 'center';
  for (const hd of LY.holds ? holds : []) {
    const a = x(hd.start), b = x(hd.end); if (b - a < 30 || a < PL - 1 || b > plotR + 1) continue;
    const yy = Math.round(y(hd.semis) - hb / 2 - 10) + 0.5;
    const len = `${(hd.end - hd.start).toFixed(1)}s`; const word = holdWord(hd); let label = word ? `${len} · ${word}` : len;
    if (b - a < ctx.measureText(label).width + 18) label = len; const tw = ctx.measureText(label).width + 8; if (b - a < tw + 10) continue; // a bracket is only useful with its length
    if (!claim(a, yy - 7, b, yy + 4)) continue;
    ctx.strokeStyle = rgba(TH.ink, 0.32); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(a + 2, yy + 4); ctx.lineTo(a + 2, yy); ctx.lineTo(b - 2, yy); ctx.lineTo(b - 2, yy + 4); ctx.stroke();
    ctx.fillStyle = COL.cream; ctx.fillRect((a + b) / 2 - tw / 2, yy - 6, tw, 12); ctx.fillStyle = COL.text; ctx.fillText(label, (a + b) / 2, yy);
  }

  // note names: above the block, or below it when that is taken; with a take, ✓ or how far off the note was (in semitones)
  ctx.font = `600 9.5px ${FONT}`; ctx.textAlign = 'center';
  for (const n of LY.labels ? noteViews : []) {
    if (n.b - n.a < 14 || (lit && n === activeN)) continue; const d = describeHz(hzOf(n.nb.semis), a4);
    const judged = n.off != null; const ok = judged && onPitch(n.off!);
    const tail = !judged ? (!hasUser && Math.abs(d.cents) >= 30 ? ` ${d.cents > 0 ? '+' : '−'}${Math.abs(d.cents)}¢` : '') : ok ? ' ✓' : ` ${n.off! > 0 ? '+' : '−'}${Math.abs(n.off!).toFixed(1)}`;
    const text = d.label + tail; const tw = ctx.measureText(text).width; const cx = (n.a + n.b) / 2;
    let ly = n.yy - hb / 2 - 7; if (!claim(cx - tw / 2 - 3, ly - 6, cx + tw / 2 + 3, ly + 6)) { ly = n.yy + hb / 2 + 7; if (!claim(cx - tw / 2 - 3, ly - 6, cx + tw / 2 + 3, ly + 6)) continue; }
    ctx.fillStyle = rgba(TH.canvas, 0.82); roundRect(ctx, cx - tw / 2 - 3, ly - 6, tw + 6, 12, 4); ctx.fill();
    ctx.fillStyle = !judged ? REG[n.reg].text : ok ? TH.refText : n.off! > 0 ? TH.userText : TH.loText; ctx.fillText(text, cx, ly + 0.5);
  }

  // each phrase's highest and lowest pitch (of the part in view), labelled in Hz, when the notes are not shown
  ctx.font = `600 10px ${FONT}`;
  for (const q of !LY.notes && LY.labels ? P.phrases : []) {
    if (q.end < v.t0 || q.start > v.t1 || Math.min(x(q.end), plotR) - Math.max(x(q.start), PL) < 70) continue;
    const { iMax, iMin } = extremes(Math.max(q.start, v.t0), Math.min(q.end, v.t1)); if (iMax < 0 || T.semis[iMax] - T.semis[iMin] < 2) continue;
    for (const [k, up] of [[iMax, true], [iMin, false]] as const) {
      const xx = x(k * T.hop), yy = y(T.semis[k]); if (xx < PL + 6 || xx > plotR - 6) continue;
      const txt = `${Math.round(hzOf(T.semis[k]))} Hz`; const tw = ctx.measureText(txt).width; const ly = up ? yy - 17 : yy + 17;
      if (!claim(xx - tw / 2 - 7, ly - 7, xx + tw / 2 + 3, ly + 7)) continue;
      ctx.fillStyle = COL.ref; ctx.strokeStyle = COL.cream; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(xx, yy, 2.8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = rgba(TH.canvas, 0.82); roundRect(ctx, xx - tw / 2 - 8, ly - 7, tw + 12, 14, 5); ctx.fill();
      const tx = xx - tw / 2 - 4; ctx.beginPath(); if (up) { ctx.moveTo(tx - 3, ly + 2); ctx.lineTo(tx + 3, ly + 2); ctx.lineTo(tx, ly - 3); } else { ctx.moveTo(tx - 3, ly - 2); ctx.lineTo(tx + 3, ly - 2); ctx.lineTo(tx, ly + 3); } ctx.closePath(); ctx.fillStyle = rgba(TH.ref, 0.7); ctx.fill();
      ctx.fillStyle = COL.ref; ctx.textAlign = 'left'; ctx.fillText(txt, xx - tw / 2 + 2, ly + 0.5);
    }
  }
  ctx.textAlign = 'center';

  // practice section: veil everything outside it
  if (P.section) { ctx.fillStyle = rgba(TH.canvas, 0.72); const a = x(P.section.t0), b = x(P.section.t1); ctx.fillRect(0, top - 10, Math.max(0, a), iy1 - top + 10); ctx.fillRect(b, top - 10, w - b, iy1 - top + 10); }

  // loudness lane: the reciter filled, you as a line
  if (LY.loudness) { const lane = iy1 - iy0; const g = ctx.createLinearGradient(0, iy0, 0, iy1); g.addColorStop(0, rgba(TH.refSoft, 0.55)); g.addColorStop(1, rgba(TH.refSoft, 0.12));
    ctx.beginPath(); ctx.moveTo(PL, iy1); const cols = Math.ceil((plotR - PL) / 2); const edge: [number, number][] = [];
    for (let k = 0; k <= cols; k++) {
      const px = PL + k * 2; const ta = tAt(px), tb = tAt(px + 2); let e = 0;
      for (let i = Math.max(0, Math.floor(ta / T.hop)); i < Math.min(T.energy.length, Math.max(Math.floor(ta / T.hop) + 1, Math.ceil(tb / T.hop))); i++) if (T.energy[i] > e) e = T.energy[i];
      const yy = iy1 - e * lane * 0.95; ctx.lineTo(px, yy); edge.push([px, yy]);
    }
    ctx.lineTo(plotR, iy1); ctx.closePath(); ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = rgba(TH.ref, 0.45); ctx.lineWidth = 1; ctx.beginPath(); edge.forEach(([px, yy], k) => (k ? ctx.lineTo(px, yy) : ctx.moveTo(px, yy))); ctx.stroke();
    if (U && hasUser && U.energy) {
      ctx.strokeStyle = COL.user; ctx.lineWidth = 1.4; ctx.lineJoin = 'round'; ctx.beginPath(); let pen = false, lastT = -1;
      const a = Math.max(0, nearest(U.times, v.t0) - 1), b = Math.min(U.times.length - 1, nearest(U.times, v.t1) + 1); const us = Math.max(1, Math.floor((b - a) / (plotR - PL)));
      for (let i = a; i <= b; i += us) { const t = U.times[i]; const yy = iy1 - U.energy[i] * lane * 0.95; if (pen && t - lastT < 0.12) ctx.lineTo(x(t), yy); else ctx.moveTo(x(t), yy); pen = true; lastT = t; }
      ctx.stroke();
    }
  }

  // playheads, each with its pitch: the reciter's Hz tagged on the axis, yours next to your dot
  const headLine = (t: number) => { const xx = x(t); const g = ctx.createLinearGradient(0, top - 10, 0, iy1); g.addColorStop(0, rgba(TH.ink, 0)); g.addColorStop(0.45, rgba(TH.ink, 0.55)); g.addColorStop(1, rgba(TH.ink, 0.12)); ctx.strokeStyle = g; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(xx, top - 10); ctx.lineTo(xx, iy1); ctx.stroke(); };
  const dot = (xx: number, yy: number, ring: string) => { const r = 5 + breathe; ctx.fillStyle = ring; ctx.globalAlpha = 0.16; ctx.beginPath(); ctx.arc(xx, yy, r * 2.4, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1; ctx.fillStyle = COL.cream; ctx.strokeStyle = ring; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(xx, yy, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); };
  const tags: (() => void)[] = []; // drawn after the clip is lifted
  if (ph != null && ph >= v.t0 && ph <= v.t1) {
    headLine(ph); const s = refAt(ph);
    if (Number.isFinite(s)) { const xx = x(ph), yy = y(s); dot(xx, yy, COL.ref);
      if (LY.current && P.active && !hasUser && !activeN) tags.push(() => { const nm = describeHz(hzOf(s), a4).label; const right = xx + 14 + 40 < plotR; pill(ctx, nm, right ? xx + 14 : xx - 14, yy, COL.cream, COL.refText, { align: right ? 'left' : 'right', border: rgba(TH.ref, 0.45) }); });
      tags.push(() => { ctx.strokeStyle = rgba(TH.ref, 0.35); ctx.setLineDash([2, 3]); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(PL, yy); ctx.lineTo(xx - 8, yy); ctx.stroke(); ctx.setLineDash([]); if (!(cross && cross.y <= bot && Math.abs(cross.y - yy) < 20)) pill(ctx, String(Math.round(hzOf(s))), PL - 4, yy, COL.ref, COL.cream, { align: 'right' }); }); }
  }
  if (lit && activeN && nowT != null) tags.push(() => { // "now" tag above the sounding note: its name, Hz and register
    const n = activeN, d = describeHz(hzOf(n.nb.semis), a4); const big = d.label, small = `${Math.round(hzOf(n.nb.semis))} Hz · ${REG[n.reg].name.toLowerCase()}`;
    ctx.font = `700 14px ${FONT}`; const bw = ctx.measureText(big).width; ctx.font = `500 11px ${FONT}`; const sw = ctx.measureText(small).width; const tw = bw + sw + 30;
    const cx = Math.max(PL + tw / 2 + 2, Math.min(plotR - tw / 2 - 2, x(nowT))); const cy = Math.max(top + 4, n.yy - hb / 2 - 20);
    ctx.save(); ctx.shadowColor = rgba(TH.shadow, 0.22); ctx.shadowBlur = 12; ctx.shadowOffsetY = 3; ctx.fillStyle = COL.ink; roundRect(ctx, cx - tw / 2, cy - 13, tw, 26, 13); ctx.fill(); ctx.restore();
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = COL.cream; ctx.font = `700 14px ${FONT}`; ctx.fillText(big, cx - tw / 2 + 12, cy + 0.5);
    ctx.font = `500 11px ${FONT}`; ctx.fillStyle = rgba(TH.canvas, 0.78); ctx.fillText(small, cx - tw / 2 + 18 + bw, cy + 0.5);
    ctx.fillStyle = COL.ink; ctx.beginPath(); ctx.moveTo(cx - 5, cy + 12); ctx.lineTo(cx + 5, cy + 12); ctx.lineTo(cx, cy + 17); ctx.closePath(); ctx.fill();
  });
  const userTag = (t: number, s: number) => { if (!U || !Number.isFinite(s)) return; const xx = x(t), yy = y(s); dot(xx, yy, COL.user); if (U.baseHz) { const hz = Math.round(U.baseHz * 2 ** (s / 12)); const vs = activeN ? s - activeN.nb.semis : NaN; const verdict = !Number.isFinite(vs) ? '' : onPitch(vs) ? ' ✓' : ` ${vs > 0 ? '+' : '−'}${Math.abs(vs).toFixed(1)}`;
      tags.push(() => { const right = xx + 12 + 90 < plotR; pill(ctx, `you ${hz} Hz${verdict}`, right ? xx + 12 : xx - 12, yy, COL.cream, COL.userText, { align: right ? 'left' : 'right', border: rgba(TH.user, 0.5) }); }); } };
  if (uph != null && uph >= v.t0 && uph <= v.t1) { headLine(uph); userTag(uph, userAt(uph).s); }
  else if (P.recording && U && hasUser) { const n = U.times.length - 1; let i = n; while (i > 0 && !Number.isFinite(U.semis[i]) && U.times[n] - U.times[i] < 0.3) i--; if (Number.isFinite(U.semis[i]) && U.times[n] - U.times[i] < 0.3 && U.times[i] >= v.t0 && U.times[i] <= v.t1) userTag(U.times[i], U.semis[i]); }

  // phrase lane: numbered, tap to practise a phrase; after a take each phrase shows how it went
  hits.ph = []; ctx.font = `600 10px ${FONT}`; ctx.textAlign = 'center';
  P.phrases.forEach((q, i) => {
    const a = x(q.start), b = x(q.end); if (b < PL || a > plotR) return; const inSel = sel && q.start >= sel.t0 - 0.05 && q.end <= sel.t1 + 0.05; const vd = verdictOf(q);
    ctx.fillStyle = inSel ? TH.primary : vd?.verdict === 'close' ? rgba(TH.goodLine, 0.24) : vd?.verdict === 'work' ? rgba(TH.user, 0.22) : i === curPh ? rgba(TH.ref, 0.26) : rgba(TH.neutral, 0.11);
    roundRect(ctx, a + 1, L.py, Math.max(3, b - a - 2), 14, 7); ctx.fill();
    if (i === curPh && vd && !inSel) { ctx.strokeStyle = rgba(TH.ref, 0.55); ctx.lineWidth = 1; roundRect(ctx, a + 1.5, L.py + 0.5, Math.max(3, b - a - 3), 13, 6.5); ctx.stroke(); }
    // the result is written as well as coloured: ✓ close, ! practise, ? unsure (alignment), – left out
    const long = vd?.verdict === 'close' ? `${i + 1} ✓ close` : vd?.verdict === 'work' ? `${i + 1} ! practise` : vd?.verdict === 'uncertain' ? `${i + 1} ? unsure` : vd?.verdict === 'left-out' ? `${i + 1} – left out` : String(i + 1);
    const short = vd?.verdict === 'close' ? `${i + 1}✓` : vd?.verdict === 'work' ? `${i + 1}!` : vd?.verdict === 'uncertain' ? `${i + 1}?` : String(i + 1);
    const text = b - a > ctx.measureText(long).width + 24 ? long : b - a > ctx.measureText(short).width + 12 ? short : String(i + 1);
    if (b - a > 20) { ctx.fillStyle = inSel ? COL.cream : vd?.verdict === 'close' ? TH.refText : vd?.verdict === 'work' ? TH.userText : COL.text; ctx.fillText(text, (a + b) / 2, L.py + 7.5); }
    hits.ph.push({ x0: a, x1: b, i });
  });
  ctx.font = `10px ${FONT}`; ctx.fillStyle = COL.faint; // pauses (breaths, stops) between phrases
  for (let i = 1; i < P.phrases.length; i++) {
    const g0 = P.phrases[i - 1].end, g1 = P.phrases[i].start; if (g1 - g0 < 0.2) continue; const a = x(g0), b = x(g1); if (b < PL || a > plotR) continue;
    const short = `${(g1 - g0).toFixed(1)}s`, long = `pause ${short}`; const t = b - a >= ctx.measureText(long).width + 12 ? long : b - a >= ctx.measureText(short).width + 8 ? short : '';
    if (t) ctx.fillText(t, (a + b) / 2, L.py + 7.5);
  }
  ctx.restore(); // ---- end of plot clip

  // left-gutter labels for the loudness lane
  ctx.font = `10px ${FONT}`; ctx.textAlign = 'right'; ctx.fillStyle = COL.faint; if (LY.loudness) ctx.fillText(L.wide ? 'Loudness' : 'Loud', PL - 10, (iy0 + iy1) / 2);
  ctx.strokeStyle = COL.grid; ctx.beginPath(); ctx.moveTo(PL, iy1 + 0.5); ctx.lineTo(plotR, iy1 + 0.5); ctx.stroke();

  // right gutter: how long each voice spends at each pitch, with the resting pitches labelled
  if (L.wide && LY.profile && T.profile.length) {
    const gx = plotR + 12, gw = 38; const rows = T.profile.length; const yRaw = (s: number) => top + ((hi - s) / (hi - lo)) * (bot - top); const ry = (b: number) => yRaw(glo + ((b + 0.5) / rows) * (ghi - glo));
    ctx.strokeStyle = COL.grid; ctx.beginPath(); ctx.moveTo(gx + 0.5, top - 4); ctx.lineTo(gx + 0.5, bot + 4); ctx.stroke();
    ctx.save(); ctx.beginPath(); ctx.rect(gx - 1, top - 8, w - gx, bot - top + 12); ctx.clip(); // the profile covers the whole recitation; show the part in range
    const prof = () => { ctx.beginPath(); ctx.moveTo(gx, yRaw(glo)); for (let b = 0; b < rows; b++) ctx.lineTo(gx + T.profile[b] * gw, ry(b)); ctx.lineTo(gx, yRaw(ghi)); ctx.closePath(); };
    const yH = y(T.registers.high), yL = y(T.registers.low);
    for (const [reg, y0, y1] of [['high', top - 20, yH], ['middle', yH, yL], ['low', yL, bot + 20]] as [Register, number, number][]) {
      if (y1 <= y0) continue; ctx.save(); ctx.beginPath(); ctx.rect(gx, y0, gw + 2, y1 - y0); ctx.clip(); prof(); ctx.fillStyle = reg === 'middle' ? rgba(TH.refSoft, 0.36) : REG[reg].fill.replace(/[\d.]+\)$/, '0.45)'); ctx.fill(); ctx.restore();
    }
    prof(); ctx.strokeStyle = rgba(TH.ref, 0.55); ctx.lineWidth = 1; ctx.stroke();
    if (U && hasUser) {
      if (cache.src !== U || cache.n !== U.times.length || cache.lo !== glo || cache.hi !== ghi) { cache.src = U; cache.n = U.times.length; cache.lo = glo; cache.hi = ghi; cache.prof = pitchProfile(U.semis, glo, ghi, rows); }
      const up = cache.prof!; ctx.strokeStyle = COL.user; ctx.lineWidth = 1.4; ctx.beginPath(); for (let b = 0; b < rows; b++) { const xx = gx + up[b] * gw; if (b) ctx.lineTo(xx, ry(b)); else ctx.moveTo(xx, ry(b)); } ctx.stroke();
    }
    ctx.restore();
    ctx.textAlign = 'left'; let lastY = Infinity;
    for (const l of [...T.levels].reverse().sort((p, q) => q.semis - p.semis)) {
      if (l.semis < lo || l.semis > hi) continue; const yy = y(l.semis); if (Math.abs(lastY - yy) < 13) continue; lastY = yy;
      ctx.font = l.home ? `600 11px ${FONT}` : `11px ${FONT}`; ctx.fillStyle = l.home ? COL.ref : COL.text; ctx.fillText(String(Math.round(l.hz)), gx + gw + 8, yy);
      if (l.home) { const tw = ctx.measureText(String(Math.round(l.hz))).width; ctx.font = `9px ${FONT}`; ctx.fillStyle = COL.ref; ctx.fillText('home', gx + gw + 8 + tw + 4, yy + 0.5); }
    }
    ctx.font = `10px ${FONT}`; ctx.fillStyle = COL.faint; ctx.textAlign = 'left'; ctx.fillText('time at pitch', gx, bot + 11);
  }
  for (const f of tags) f();

  // insight markers
  hits.m = []; ctx.font = `500 11px ${FONT}`; ctx.textBaseline = 'middle';
  for (const m of LY.markers ? P.markers : []) {
    const xm = x((m.t0 + m.t1) / 2); if (xm < PL - 6 || xm > plotR + 6) continue; const col = MARK_COLOR[m.kind]; const act = P.activeMarker === m.id;
    ctx.strokeStyle = col; ctx.globalAlpha = act ? 0.6 : 0.32; ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(Math.max(PL, x(m.t0)), LANE_T + 2); ctx.lineTo(Math.min(plotR, x(m.t1)), LANE_T + 2); ctx.stroke();
    ctx.setLineDash([1, 4]); ctx.lineWidth = 1; ctx.globalAlpha = act ? 0.45 : 0.18; ctx.beginPath(); ctx.moveTo(xm, LANE_T + 6); ctx.lineTo(xm, bot); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
    const r = act ? 6.5 : 4.5; ctx.fillStyle = col; ctx.globalAlpha = 0.18; ctx.beginPath(); ctx.arc(xm, 15, r * 2.2, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
    ctx.beginPath(); ctx.arc(xm, 15, r, 0, Math.PI * 2); ctx.fill(); if (act) { ctx.strokeStyle = COL.ink; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(xm, 15, r + 3, 0, Math.PI * 2); ctx.stroke(); }
    hits.m.push({ x: xm, id: m.id });
  }
  const hovM = LY.tooltips && hover && hover.y < LANE_T + 4 ? hits.m.find(m => Math.abs(m.x - hover.x) < 12) : null;
  if (hovM) { const m = P.markers.find(q => q.id === hovM.id)!; const label = `${clock(m.t0)} · ${m.title}`; ctx.font = `500 11px ${FONT}`; const tw = ctx.measureText(label).width + 18; let lx = hovM.x + 12; if (lx + tw > w - 4) lx = hovM.x - 12 - tw;
    ctx.fillStyle = COL.ink; roundRect(ctx, lx, 4, tw, 22, 11); ctx.fill(); ctx.fillStyle = COL.cream; ctx.textAlign = 'left'; ctx.fillText(label, lx + 9, 15.5); }

  // phrase lane hover: what the phrase is and how it went
  const hovP = LY.tooltips && hover && !cross && !preview && hover.y > L.py - 5 && hover.y < L.py + 19 ? hits.ph.find(q => hover.x >= q.x0 - 3 && hover.x <= q.x1 + 3) ?? null : null;
  const hx = hover?.x ?? 0;
  if (hovP) {
    const q = P.phrases[hovP.i]; const vd = verdictOf(q); const { iMax, iMin } = extremes(q.start, q.end);
    const parts = [`Phrase ${hovP.i + 1}`, `${fmtT(q.start, true)}–${fmtT(q.end, true)}`, `${(q.end - q.start).toFixed(1)} s`];
    if (iMax >= 0) parts.push(`${Math.round(hzOf(T.semis[iMin]))}–${Math.round(hzOf(T.semis[iMax]))} Hz`);
    if (vd) parts.push(vd.verdict === 'close' ? `close: about ${Math.round(vd.maeCents)}¢ from the reciter` : vd.verdict === 'work' ? (vd.maeCents >= 60 ? `about ${Math.round(vd.maeCents)}¢ from the reciter` : 'an issue is marked in it')
      : vd.verdict === 'uncertain' ? `not judged: alignment uncertain${vd.reasons.length ? ` (${vd.reasons[0]})` : ''}` : vd.verdict === 'left-out' ? 'left out of the comparison' : 'too little voice to compare');
    parts.push('tap to practise');
    const text = parts.join(' · '); ctx.font = `500 11px ${FONT}`; const tw = ctx.measureText(text).width + 18;
    const lx = Math.max(4, Math.min(w - tw - 4, hx - tw / 2)); const ly = L.py - 30;
    ctx.save(); ctx.shadowColor = rgba(TH.shadow, 0.18); ctx.shadowBlur = 12; ctx.shadowOffsetY = 4; ctx.fillStyle = COL.ink; roundRect(ctx, lx, ly, tw, 22, 11); ctx.fill(); ctx.restore();
    ctx.fillStyle = COL.cream; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(text, lx + 9, ly + 11.5);
  }

  // hover crosshair with an exact readout
  const ct = cross ? tAt(cross.x) : null;

  // time axis: start, round ticks, end; the playhead (and the hover time) in pills
  const ty = L.ty; ctx.font = `11px ${FONT}`; ctx.textBaseline = 'middle';
  const phX = ph != null && ph >= v.t0 && ph <= v.t1 ? Math.min(plotR - 26, Math.max(PL + 26, x(ph))) : null;
  const used: [number, number][] = []; const free = (a: number, b: number) => used.every(([u0, u1]) => b + 8 < u0 || a - 8 > u1);
  const pillW = (t: string) => ctx.measureText(t).width + 14;
  if (phX != null) { const pw = pillW(fmtT(ph!, fine)); used.push([phX - pw / 2, phX + pw / 2]); }
  if (cross && ct != null) { const cx = Math.min(plotR - 30, Math.max(PL + 30, cross.x)); const pw = pillW(fmtT(ct, true)); used.push([cx - pw / 2, cx + pw / 2]); }
  const label = (t: string, xx: number, align: 'left' | 'right' | 'center', col: string) => { const tw = ctx.measureText(t).width; const a = align === 'left' ? xx : align === 'right' ? xx - tw : xx - tw / 2; if (!free(a, a + tw)) return; used.push([a, a + tw]); ctx.fillStyle = col; ctx.textAlign = align; ctx.fillText(t, xx, ty); };
  label(fmtT(v.t0, fine), PL, 'left', COL.text); label(fmtT(v.t1, fine), plotR, 'right', COL.text);
  const tstep = [0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120].find(s => (s / (v.t1 - v.t0)) * (plotR - PL) >= 90) ?? 120;
  for (let t = Math.ceil((v.t0 + 0.01) / tstep) * tstep; t < v.t1 - 0.01; t += tstep) label(fmtT(t, tstep < 1), x(t), 'center', COL.faint);
  { const mn = MINOR[tstep] ?? tstep / 5; const minorOk = (mn / (v.t1 - v.t0)) * (plotR - PL) >= 7; ctx.strokeStyle = rgba(TH.ink, 0.28); ctx.lineWidth = 1; ctx.beginPath();
    for (let t = Math.ceil(v.t0 / mn - 1e-6) * mn; t <= v.t1 + 1e-6; t += mn) { const major = Math.abs(t / tstep - Math.round(t / tstep)) < 1e-4; if (!major && !minorOk) continue; const xx = Math.round(x(t)) + 0.5; if (xx < PL || xx > plotR) continue; ctx.moveTo(xx, iy1 + 1); ctx.lineTo(xx, iy1 + (major ? 6 : 3.5)); }
    ctx.stroke(); }
  if (phX != null) pill(ctx, fmtT(ph!, fine), phX, ty, COL.ink, COL.cream, { font: `500 11px ${FONT}` });

  if (cross && ct != null) {
    const xx = cross.x; ctx.strokeStyle = rgba(TH.ink, 0.3); ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(Math.round(xx) + 0.5, top - 6); ctx.lineTo(Math.round(xx) + 0.5, iy1); ctx.stroke();
    if (cross.y <= bot) { ctx.beginPath(); ctx.moveTo(PL, Math.round(cross.y) + 0.5); ctx.lineTo(plotR, Math.round(cross.y) + 0.5); ctx.stroke(); }
    ctx.setLineDash([]);
    if (cross.y <= bot) pill(ctx, String(Math.round(hzOf(sAtY(cross.y)))), PL - 4, cross.y, COL.ink, COL.cream, { align: 'right' });
    pill(ctx, fmtT(ct, true), Math.min(plotR - 30, Math.max(PL + 30, xx)), ty, rgba(TH.ink, 0.78), COL.cream, { font: `500 11px ${FONT}` });
    const rs = refAt(ct); const { s: us, i: ui } = userAt(ct); const ri = Math.round(ct / T.hop);
    const ring = (yy: number, col: string) => { ctx.fillStyle = COL.cream; ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(xx, yy, 4, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); };
    if (Number.isFinite(rs)) ring(y(rs), COL.ref); if (Number.isFinite(us)) ring(y(us), COL.user);
    // readout card
    const pi = P.phrases.findIndex(q => ct >= q.start && ct <= q.end);
    const rows: { text: string; color: string; dot?: string; bold?: boolean }[] = [{ text: `${fmtT(ct, true)}${pi >= 0 ? `  ·  phrase ${pi + 1}` : ''}`, color: COL.faint }];
    rows.push(Number.isFinite(rs) ? { text: `Reciter  ${Math.round(hzOf(rs))} Hz · ${noteOf(hzOf(rs), a4)}`, color: COL.ink, dot: COL.ref, bold: true } : { text: `Reciter  ${breakKind(T, ri)}`, color: COL.text, dot: COL.ref });
    if (Number.isFinite(rs)) {
      let near: (typeof T.levels)[number] | null = null; for (const l of T.levels) if (!near || Math.abs(l.semis - rs) < Math.abs(near.semis - rs)) near = l; const home = T.levels.find(l => l.home);
      const where = near && Math.abs(near.semis - rs) < 0.35 ? `on resting pitch ${Math.round(near.hz)} Hz${near.home ? ' (home)' : ''}` : home ? `${semisText(rs - home.semis)} ${rs > home.semis ? 'above' : 'below'} home` : '';
      const hd = T.holds.find(q => ct >= q.start && ct <= q.end); const nb = T.notes.find(q => ct >= q.start && ct <= q.end); const reg = registerOf(rs, T.registers);
      let what: string;
      if (hd) what = `held ${(hd.end - hd.start).toFixed(1)} s, ${holdDetail(hd)}`;
      else if (nb) what = `a ${(nb.end - nb.start).toFixed(2)} s note`;
      else { const k = Math.max(1, Math.round(0.04 / T.hop)); const sa = T.semis[ri - k], sb = T.semis[ri + k]; const sl = Number.isFinite(sa) && Number.isFinite(sb) ? (sb - sa) / (2 * k * T.hop) : NaN;
        what = !Number.isFinite(sl) ? '' : Math.abs(sl) < 4 ? 'steady' : `${sl > 0 ? 'rising' : 'falling'}${Math.abs(sl) >= 15 ? ' fast' : ''}`; }
      rows.push({ text: [REG[reg].name, what].filter(Boolean).join(' · '), color: REG[reg].text, dot: REG[reg].line });
      if (where) rows.push({ text: where.charAt(0).toUpperCase() + where.slice(1), color: COL.faint });
    }
    if (hasUser && U) {
      if (Number.isFinite(us) && U.baseHz) { const uhz = U.baseHz * 2 ** (us / 12); rows.push({ text: `You  ${Math.round(uhz)} Hz · ${noteOf(uhz, a4)}`, color: COL.ink, dot: COL.user, bold: true }); }
      else rows.push({ text: 'You  no pitch here', color: COL.text, dot: COL.user });
      const nv = noteViews.find(n => ct >= n.nb.start && ct <= n.nb.end && n.off != null); const what = U.relative ? "the reciter's melody" : "the reciter's pitch";
      if (nv) { const d = nv.off!; rows.push(onPitch(d) ? { text: `This note: on ${what} ✓`, color: COL.good } : { text: `This note: ${semisText(d)} ${d > 0 ? 'high, aim lower' : 'low, aim higher'}`, color: d > 0 ? COL.userText : COL.lowText }); }
      else if (Number.isFinite(rs) && Number.isFinite(us)) { const d = us - rs;
        rows.push(Math.abs(d) < 0.3 ? { text: `On ${what}`, color: COL.good } : { text: `${semisText(d)} ${d > 0 ? 'above' : 'below'} ${what}`, color: d > 0 ? COL.userText : COL.lowText }); }
      if ((nv || (Number.isFinite(rs) && Number.isFinite(us))) && U.relative) rows.push({ text: 'compared in your own register', color: COL.faint });
    }
    const re = ri >= 0 && ri < T.energy.length ? T.energy[ri] : 0; const ue = hasUser && U?.energy && ui >= 0 && Math.abs(U.times[ui] - ct) < 0.08 ? U.energy[ui] : null;
    rows.push({ text: `Loudness  ${Math.round(re * 100)}%${ue != null ? ` · you ${Math.round(ue * 100)}%` : ''}`, color: COL.text });
    ctx.font = `600 12px ${FONT}`; const cw = Math.max(...rows.map(r => ctx.measureText(r.text).width)) + 34, chh = rows.length * 19 + 12;
    let cx = xx + 16; if (cx + cw > plotR) cx = xx - 16 - cw; let cy = cross.y - chh / 2; cy = Math.max(top - 4, Math.min(iy1 - chh, cy));
    ctx.save(); ctx.shadowColor = rgba(TH.shadow, 0.16); ctx.shadowBlur = 18; ctx.shadowOffsetY = 6; ctx.fillStyle = rgba(TH.canvas, 0.97); roundRect(ctx, cx, cy, cw, chh, 12); ctx.fill(); ctx.restore();
    ctx.strokeStyle = rgba(TH.line2, 0.9); ctx.lineWidth = 1; roundRect(ctx, cx + 0.5, cy + 0.5, cw - 1, chh - 1, 12); ctx.stroke();
    rows.forEach((r, k) => { const ry = cy + 15 + k * 19; let tx = cx + 12; if (r.dot) { ctx.fillStyle = r.dot; ctx.beginPath(); ctx.arc(tx + 3.5, ry, 3.5, 0, Math.PI * 2); ctx.fill(); tx += 13; }
      ctx.font = r.bold ? `600 12px ${FONT}` : `12px ${FONT}`; ctx.fillStyle = r.color; ctx.textAlign = 'left'; ctx.fillText(r.text, tx, ry); });
  }
  ctx.textAlign = 'left';
}

function drawMini(c: HTMLCanvasElement | null, w: number, h: number, P: RibbonProps, v: Span) {
  if (!c) return; const mh = 34, dpr = Math.min(2, window.devicePixelRatio || 1); const { PL, plotR } = ribbonLayout(w, h, P.layers);
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(mh * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(mh * dpr); }
  const ctx = c.getContext('2d')!; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, mh);
  const T = P.track, [lo, hi] = T.range; const x = (t: number) => PL + (t / T.duration) * (plotR - PL); const y = (s: number) => 4 + ((hi - s) / (hi - lo)) * (mh - 8);
  const step = Math.max(1, Math.floor(T.semis.length / (plotR - PL)));
  ctx.strokeStyle = rgba(TH.ref, 0.6); ctx.lineWidth = 1; ctx.beginPath(); let pen = false;
  for (let i = 0; i < T.semis.length; i += step) { const s = T.semis[i]; if (!Number.isFinite(s)) { pen = false; continue; } if (pen) ctx.lineTo(x(i * T.hop), y(s)); else { ctx.moveTo(x(i * T.hop), y(s)); pen = true; } } ctx.stroke();
  const U = P.getUser(); if (U && U.times.length) { ctx.strokeStyle = rgba(TH.user, 0.6); ctx.beginPath(); pen = false; const us = Math.max(1, Math.floor(U.times.length / (plotR - PL))); for (let i = 0; i < U.times.length; i += us) { const s = U.semis[i]; if (!Number.isFinite(s)) { pen = false; continue; } if (pen) ctx.lineTo(x(U.times[i]), y(s)); else { ctx.moveTo(x(U.times[i]), y(s)); pen = true; } } ctx.stroke(); }
  for (const m of P.layers?.markers === false ? [] : P.markers) { ctx.fillStyle = MARK_COLOR[m.kind]; ctx.beginPath(); ctx.arc(x((m.t0 + m.t1) / 2), 4, 2, 0, Math.PI * 2); ctx.fill(); }
  ctx.fillStyle = rgba(TH.ref, 0.06); ctx.strokeStyle = rgba(TH.ref, 0.35); roundRect(ctx, x(v.t0), 1, Math.max(6, x(v.t1) - x(v.t0)), mh - 2, 6); ctx.fill(); ctx.stroke();
  const { ref } = P.getPlayheads(); if (ref != null) { ctx.fillStyle = rgba(TH.ink, 0.75); ctx.fillRect(x(ref), 2, 1, mh - 4); }
}

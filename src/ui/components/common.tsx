import React, { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronIcon, CheckIcon } from '../studio/icons';
import type { Profile, Session, Settings } from '../../store/db';
import type { View, Tool } from '../viz/charts';
import { fmtTime } from '../viz/draw';

// ----------------------------------------------------------------- app context
export type Page = 'dashboard' | 'library' | 'analysis' | 'training' | 'compare' | 'reports' | 'settings';
export interface Nav { page: Page; profileId?: string; sessionId?: string; section?: { start: number; end: number } | null; userId?: string; }
export interface AppCtx {
  profiles: Profile[]; sessions: Session[]; settings: Settings; reload: () => Promise<void>;
  setSettings: (s: Settings) => void; nav: Nav; go: (n: Nav) => void; toast: (msg: string, tone?: 'good' | 'warn' | 'info') => void;
}
export const Ctx = createContext<AppCtx>(null as any);
export const useApp = () => useContext(Ctx);

// ----------------------------------------------------------------- audio player
export interface Player { playing: boolean; time: number; rate: number; loop: boolean; ready: boolean;
  play: (from?: number, to?: number | null) => Promise<number | null>; pause: () => void; toggle: () => void; seek: (t: number) => void; setRate: (r: number) => void; setLoop: (l: boolean) => void; }

/** HTMLAudioElement-based player: pitch-preserving slow playback, section looping. */
export function usePlayer(blob: Blob | null): Player {
  const el = useRef<HTMLAudioElement | null>(null); const range = useRef<{ from: number; to: number | null }>({ from: 0, to: null });
  const [playing, setPlaying] = useState(false); const [time, setTime] = useState(0); const [rate, setRateS] = useState(1); const [loop, setLoopS] = useState(false); const [ready, setReady] = useState(false);
  const loopRef = useRef(false); loopRef.current = loop;
  useEffect(() => {
    if (!blob) { setReady(false); return; }
    const url = URL.createObjectURL(blob); const a = new Audio(); a.preload = 'auto'; a.src = url;
    (a as any).preservesPitch = true; (a as any).webkitPreservesPitch = true; (a as any).mozPreservesPitch = true;
    a.onended = () => setPlaying(false); a.onpause = () => setPlaying(false); a.onplay = () => setPlaying(true); a.oncanplay = () => setReady(true);
    el.current = a; setReady(false);
    return () => { a.pause(); a.src = ''; URL.revokeObjectURL(url); el.current = null; };
  }, [blob]);
  useEffect(() => {
    if (!playing) return; let raf = 0;
    const tick = () => {
      const a = el.current; if (!a) return; const t = a.currentTime; setTime(t);
      const r = range.current; if (r.to != null && t >= r.to) { if (loopRef.current) a.currentTime = r.from; else { a.pause(); range.current.to = null; } }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick); return () => cancelAnimationFrame(raf);
  }, [playing]);
  const play = useCallback((from?: number, to?: number | null) => {
    const a = el.current; if (!a) return Promise.resolve(null); if (from != null) { a.currentTime = Math.max(0, from); range.current = { from, to: to ?? null }; } else if (to === undefined && range.current.to != null && a.currentTime >= range.current.to) range.current.to = null;
    a.playbackRate = rate; return a.play().then(() => performance.now(), () => null);
  }, [rate]);
  return {
    playing, time, rate, loop, ready, play,
    pause: () => el.current?.pause(),
    toggle: () => (el.current?.paused ? play() : el.current?.pause()),
    seek: (t: number) => { if (el.current) { el.current.currentTime = Math.max(0, t); setTime(t); range.current.to = null; } },
    setRate: (r: number) => { setRateS(r); if (el.current) el.current.playbackRate = r; },
    setLoop: setLoopS,
  };
}

// ----------------------------------------------------------------- small components
/** An "i" button with a short explanation. The explanation is kept inside the window and closes on Escape or a click elsewhere. */
export function Info({ text }: { text: string }) {
  const [open, setOpen] = useState(false); const [shift, setShift] = useState(0);
  const wrap = useRef<HTMLSpanElement>(null), pop = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (!open || !pop.current) { setShift(0); return; }
    const r = pop.current.getBoundingClientRect(), m = 10, w = document.documentElement.clientWidth;
    const dx = r.right > w - m ? w - m - r.right : r.left < m ? m - r.left : 0; if (dx) setShift(s => s + dx);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    // Escape closes only this explanation, not the sheet or dialog it sits in: handled first (capture) and stopped there
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    document.addEventListener('pointerdown', away); window.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('pointerdown', away); window.removeEventListener('keydown', esc, true); };
  }, [open]);
  return <span className="info" ref={wrap}><button className="info-btn" aria-label="What does this mean?" aria-expanded={open} onClick={() => setOpen(o => !o)}>i</button>
    {open && <span className="info-pop" role="note" ref={pop} style={shift ? { transform: `translateX(${shift}px)` } : undefined}>{text}</span>}</span>;
}

export function Stat({ label, value, unit, hint, tone }: { label: string; value: string; unit?: string; hint?: string; tone?: 'good' | 'warn' }) {
  return <div className={`stat ${tone ?? ''}`}><div className="stat-label">{label}{hint && <Info text={hint} />}</div><div className="stat-value">{value}{unit && <span className="unit">{unit}</span>}</div></div>;
}

export function Progress({ stage, fraction, onCancel }: { stage: string; fraction: number; onCancel?: () => void }) {
  return <div className="progress" role="status" aria-live="polite"><div className="progress-top"><span>{stage}</span><span>{Math.round(fraction * 100)}%</span>{onCancel && <button className="btn ghost sm" onClick={onCancel}>Cancel</button>}</div><div className="bar"><div style={{ width: `${Math.max(2, fraction * 100)}%` }} /></div></div>;
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return <div className="empty"><div className="empty-title">{title}</div>{children}</div>;
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [onClose]);
  return <div className="modal-bg" onClick={onClose}><div className="modal" role="dialog" aria-modal="true" aria-label={title} onClick={e => e.stopPropagation()}><div className="modal-head"><h3>{title}</h3><button className="btn ghost sm" onClick={onClose} aria-label="Close">✕</button></div>{children}</div></div>;
}

/** Chart toolbar: pan/select mode, zoom, transport, speed, loop. */
export function ChartToolbar({ tool, setTool, view, setView, duration, selection, setSelection, player, extra }: {
  tool: Tool; setTool: (t: Tool) => void; view: View; setView: (v: View) => void; duration: number;
  selection: View | null; setSelection: (s: View | null) => void; player?: Player; extra?: React.ReactNode;
}) {
  const zoom = (k: number) => { const c = (view.t0 + view.t1) / 2, h = ((view.t1 - view.t0) * k) / 2; const span = Math.min(duration, Math.max(0.3, h * 2)); const t0 = Math.max(0, Math.min(duration - span, c - span / 2)); setView({ t0, t1: t0 + span }); };
  return (
    <div className="toolbar" role="toolbar" aria-label="Chart controls">
      <div className="seg">
        <button className={tool === 'pan' ? 'on' : ''} onClick={() => setTool('pan')} aria-pressed={tool === 'pan'}>✋ Pan</button>
        <button className={tool === 'select' ? 'on' : ''} onClick={() => setTool('select')} aria-pressed={tool === 'select'}>⇔ Select</button>
      </div>
      <div className="seg"><button onClick={() => zoom(0.6)} aria-label="Zoom in">＋</button><button onClick={() => zoom(1.6)} aria-label="Zoom out">－</button><button onClick={() => setView({ t0: 0, t1: duration })}>Fit</button>
        {selection && <button onClick={() => setView({ t0: selection.t0, t1: Math.max(selection.t1, selection.t0 + 0.3) })}>Zoom to selection</button>}</div>
      {player && <div className="seg">
        <button onClick={() => (player.playing ? player.pause() : selection ? player.play(selection.t0, selection.t1) : player.play())} disabled={!player.ready} aria-label={player.playing ? 'Pause' : 'Play'}>{player.playing ? '❚❚' : '▶'}</button>
        <button className={player.loop ? 'on' : ''} onClick={() => player.setLoop(!player.loop)} aria-pressed={player.loop} title="Loop the selection">⟲ Loop</button>
        <select value={player.rate} onChange={e => player.setRate(+e.target.value)} aria-label="Playback speed">{[0.5, 0.6, 0.75, 0.9, 1].map(r => <option key={r} value={r}>{r}×</option>)}</select>
        <span className="time">{fmtTime(player.time)}</span>
      </div>}
      {selection && <div className="seg"><span className="time">Sel {fmtTime(selection.t0)}–{fmtTime(selection.t1)}</span><button onClick={() => setSelection(null)} aria-label="Clear selection">✕</button></div>}
      {extra}
    </div>
  );
}

export const fmt = (v: number | null | undefined, d = 0) => (v == null || !Number.isFinite(v) ? '—' : v.toFixed(d));
export function downloadBlob(blob: Blob, name: string) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }
export const safeName = (s: string) => s.replace(/[^\p{L}\p{N} ._-]+/gu, '').trim().replace(/\s+/g, ' ') || 'export';
// "Name — Title", without saying the same thing twice when the two are equal
export const profileLabel = (p: Profile) => { const n = p.name.trim(), t = p.title.trim(); return n && n.toLowerCase() !== t.toLowerCase() ? `${n} — ${t}` : t || n; };

export interface PickOption { value: string; label: string; sub?: string; group?: string; tone?: 'ref' | 'user' }
/** A dropdown in the app's own style: the chosen item as a pill (initial, name, one detail line), and a grouped list.
 *  Arrow keys, Home/End, Enter and typing a letter move through it; Escape closes only the list. */
export function Picker({ value, options, onChange, label, testid }: { value: string; options: PickOption[]; onChange: (v: string) => void; label: string; testid?: string }) {
  const [open, setOpen] = useState(false); const [hi, setHi] = useState(0); const id = useId();
  const wrap = useRef<HTMLDivElement>(null), btn = useRef<HTMLButtonElement>(null), list = useRef<HTMLUListElement>(null);
  const cur = options.find(o => o.value === value) ?? options[0];
  const close = (focus = true) => { setOpen(false); if (focus) btn.current?.focus(); };
  useEffect(() => {
    if (!open) return;
    setHi(Math.max(0, options.findIndex(o => o.value === value))); list.current?.focus();
    const down = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) close(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); } }; // not the sheet behind
    addEventListener('pointerdown', down); addEventListener('keydown', esc, true);
    return () => { removeEventListener('pointerdown', down); removeEventListener('keydown', esc, true); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) list.current?.querySelector(`[data-i="${hi}"]`)?.scrollIntoView({ block: 'nearest' }); }, [hi, open]);
  const choose = (i: number) => { onChange(options[i].value); close(); };
  const onKey = (e: React.KeyboardEvent) => {
    const last = options.length - 1;
    if (e.key === 'ArrowDown') setHi(h => Math.min(last, h + 1)); else if (e.key === 'ArrowUp') setHi(h => Math.max(0, h - 1));
    else if (e.key === 'Home') setHi(0); else if (e.key === 'End') setHi(last);
    else if (e.key === 'Enter' || e.key === ' ') choose(hi); else if (e.key === 'Tab') { close(false); return; }
    else if (e.key.length === 1) { const k = options.findIndex((o, i) => i > hi && o.label.toLowerCase().startsWith(e.key.toLowerCase())); const j = k >= 0 ? k : options.findIndex(o => o.label.toLowerCase().startsWith(e.key.toLowerCase())); if (j >= 0) setHi(j); return; }
    else return;
    e.preventDefault();
  };
  const av = (o: PickOption) => <span className={`picker-av ${o.tone ?? 'ref'}`} aria-hidden>{(o.label.trim()[0] ?? '?').toUpperCase()}</span>;
  if (!cur) return null;
  return <div className={`picker ${open ? 'open' : ''}`} ref={wrap}>
    <button ref={btn} type="button" className="picker-btn" aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${cur.label}`} data-testid={testid}
      onClick={() => setOpen(o => !o)} onKeyDown={e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOpen(true); } }}>
      {av(cur)}<span className="picker-txt"><b>{cur.label}</b>{cur.sub && <small>{cur.sub}</small>}</span><span className="picker-chev"><ChevronIcon /></span>
    </button>
    {open && <ul ref={list} className="picker-menu" role="listbox" tabIndex={-1} aria-label={label} aria-activedescendant={`${id}-${hi}`} onKeyDown={onKey}>
      {options.map((o, i) => <React.Fragment key={o.value}>
        {o.group && o.group !== options[i - 1]?.group && <li className="picker-group" role="presentation">{o.group}</li>}
        <li id={`${id}-${i}`} data-i={i} role="option" aria-selected={o.value === value} className={`${i === hi ? 'hi' : ''} ${o.value === value ? 'on' : ''}`} onPointerEnter={() => setHi(i)} onClick={() => choose(i)}>
          {av(o)}<span className="picker-txt"><b>{o.label}</b>{o.sub && <small>{o.sub}</small>}</span>{o.value === value && <span className="picker-tick"><CheckIcon /></span>}
        </li>
      </React.Fragment>)}
    </ul>}
  </div>;
}

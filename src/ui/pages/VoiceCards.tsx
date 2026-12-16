import React, { useMemo } from 'react';
import type { Analysis, NoteEvent } from '../../dsp/types';
import { NOTE_NAMES } from '../../dsp/notes';
import { hzToMidi } from '../../dsp/stats';
import { fmt } from '../components/common';
import { fmtTime } from '../viz/draw';
import { PlayIcon } from '../studio/icons';

const noteOf = (midi: number) => `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
const isSharp = (midi: number) => NOTE_NAMES[((midi % 12) + 12) % 12].length > 1;
const stepsText = (s: number) => `${fmt(s, s < 10 ? 1 : 0)} note step${Math.abs(s - 1) < 0.05 ? '' : 's'}`;
const octaves = (semis: number) => { const r = Math.round((semis / 12) * 2) / 2; if (semis < 9) return 'less than an octave'; const w = Math.floor(r), half = r % 1 ? '½' : ''; return `about ${w || ''}${half} octave${r > 1 ? 's' : ''}`; };
const med = (v: number[]) => { const s = v.slice().sort((a, b) => a - b); return s.length ? s[s.length >> 1] : NaN; };
export const steadyWord = (c: number) => c <= 20 ? 'very steady' : c <= 35 ? 'steady' : c <= 60 ? 'a little wobbly' : 'wobbly';

/** "How high or low the voice sits": a keyboard strip with the time spent on each note, the usual range, the typical note
 *  and the high / low voice zones, one sentence on top, and the exact numbers folded away. */
export function PitchRange({ a }: { a: Analysis }) {
  const P = a.pitch, h = P.histogram, n = h.counts.length, a4 = a.config.a4Hz, hop = a.frames.hopSec;
  if (!n || !Number.isFinite(P.median)) return <p className="hint">No clear pitch was found in this recording.</p>;
  const ms = h.midiStart, m = (hz: number) => hzToMidi(hz, a4);
  const x = (midi: number) => Math.max(0, Math.min(100, ((midi - ms + 0.5) / n) * 100)); // % across the strip, column centres
  const max = Math.max(...h.counts), peak = h.counts.indexOf(max);
  const lowEnd = x(m(P.p15)), highStart = x(m(P.p85)), u0 = x(m(P.p2)), u1 = x(m(P.p98)), mid = x(m(P.median));
  const name = (hz: number) => noteOf(Math.round(m(hz)));
  // note names under the strip: every C, the ends, and the most-used note (skipping any that would collide)
  const marks: number[] = []; for (let i = 0; i < n; i++) { const mi = ms + i; if (i === 0 || i === n - 1 || i === peak || mi % 12 === 0) marks.push(i); }
  const shown = marks.filter((i, k) => k === 0 || i === peak || i - marks[k - 1] >= Math.max(2, Math.ceil(n / 14)) || (i === n - 1 && i - marks[k - 1] >= 2));
  return <div className="prange">
    <p className="lead-line">Mostly between <b>{name(P.p2)}</b> and <b>{name(P.p98)}</b>, around <b>{name(P.median)}</b> ({fmt(P.median)} Hz). That is {stepsText(P.robustRangeSemis)}, {octaves(P.robustRangeSemis)}. The most time is spent on <b>{noteOf(ms + peak)}</b>.</p>
    <div className="prange-plot" role="img" aria-label={`Time spent on each note from ${noteOf(ms)} to ${noteOf(ms + n - 1)}; most on ${noteOf(ms + peak)}.`}>
      <div className="prange-area">
        <i className="zone low" style={{ left: 0, width: `${lowEnd}%` }} /><i className="zone high" style={{ left: `${highStart}%`, right: 0 }} />
        <div className="prange-bars">{h.counts.map((c, i) => <span key={i} title={`${noteOf(ms + i)}: ${fmt(c * hop, 1)} s`}><i className={i === peak ? 'peak' : ''} style={{ height: `${(c / max) * 100}%` }} /></span>)}</div>
        <span className="pin" style={{ left: `${mid}%` }}><b>typical · {name(P.median)}</b></span>
      </div>
      <div className="prange-keys" aria-hidden>{h.counts.map((_, i) => <i key={i} className={isSharp(ms + i) ? 'sharp' : ''} />)}</div>
      <div className="prange-usual" style={{ left: `${u0}%`, width: `${Math.max(2, u1 - u0)}%` }}><span>usual range</span></div>
      <div className="prange-names" aria-hidden>{shown.map(i => <span key={i} className={i === peak ? 'peak' : ''} style={{ left: `${x(ms + i)}%` }}>{noteOf(ms + i)}</span>)}</div>
    </div>
    <div className="mini-legend"><span><i className="sw bar" />time on each note</span><span><i className="sw low" />low voice</span><span><i className="sw high" />high voice</span></div>
    <details className="exact">
      <summary>Exact numbers</summary>
      <div className="kv wide small">
        <span>Lowest and highest reached</span><b>{fmt(P.min)} and {fmt(P.max)} Hz <em>(minimum / maximum)</em></b>
        <span>Usual range, ignoring rare slips</span><b>{fmt(P.p2)}–{fmt(P.p98)} Hz <em>(2nd–98th percentile)</em></b>
        <span>Average and middle pitch</span><b>{fmt(P.mean)} and {fmt(P.median)} Hz <em>(mean / median)</em></b>
        <span>How far it travels</span><b>{stepsText(P.robustRangeSemis)} usually, {stepsText(P.rangeSemis)} at most <em>(range in semitones)</em></b>
        <span>How spread out the pitch is</span><b>{stepsText(P.stdSemis)} <em>(standard deviation)</em></b>
        <span>High-voice and low-voice lines</span><b>above {fmt(P.p85)} Hz, below {fmt(P.p15)} Hz <em>(85th / 15th percentile)</em></b>
        <span>Moments with a clear pitch</span><b>{fmt(P.voicedFrames * hop, 1)} s, {fmt(a.quality.voicedPct)}% of the recording <em>({P.voicedFrames} voiced frames)</em></b>
      </div>
    </details>
  </div>;
}

/** Columns with the note name under each and the share on top of the leading few. Used for the 12 note names
 *  and the 24 quarter-tone steps. */
export function NoteColumns({ values, labels, titles, top = 3, ariaLabel, tone = 'hi' }: { values: number[]; labels: (string | null)[]; titles: string[]; top?: number; ariaLabel: string; tone?: 'hi' | 'ref' }) {
  const max = Math.max(1e-9, ...values);
  const lead = new Set(values.map((v, i) => [v, i]).filter(([v]) => v > 0).sort((p, q) => q[0] - p[0]).slice(0, top).map(([, i]) => i));
  return <div className={`ncols ${tone} ${values.length > 12 ? 'dense' : ''}`} role="img" aria-label={ariaLabel}>
    {values.map((v, i) => <div key={i} className={`ncol ${lead.has(i) ? 'lead' : ''}`} title={`${titles[i]}: ${fmt(v, 1)}%`}>
      <span className="ncol-val">{lead.has(i) ? `${Math.round(v)}%` : ''}</span>
      <span className="ncol-bar"><i style={{ height: `${(v / max) * 100}%` }} /></span>
      <b>{labels[i] ?? ''}</b>
    </div>)}
  </div>;
}

/** "Notes the voice holds": the share of held time per note name, one row per note held (with the longest example
 *  to play), and every held note folded away. */
export function HeldNotes({ a, onPlay, canPlay }: { a: Analysis; onPlay: (t0: number, t1: number) => void; canPlay: boolean }) {
  const notes = a.notes;
  const dist = useMemo(() => { const c = new Array(12).fill(0); let tot = 0; for (const x of notes) { const k = ((Math.round(x.midi) % 12) + 12) % 12, d = x.end - x.start; c[k] += d; tot += d; } return c.map(v => (tot ? (v / tot) * 100 : 0)); }, [notes]);
  const rows = useMemo(() => {
    const g = new Map<number, NoteEvent[]>(); for (const x of notes) { const k = Math.round(x.midi); if (!g.has(k)) g.set(k, []); g.get(k)!.push(x); }
    return [...g.entries()].map(([midi, ns]) => ({ midi, label: `${ns[0].name}${ns[0].octave}`, count: ns.length, total: ns.reduce((s, x) => s + x.end - x.start, 0),
      steady: med(ns.map(x => x.stabilityCents)), hz: med(ns.map(x => x.hz)), best: ns.reduce((b, x) => (x.end - x.start > b.end - b.start ? x : b)) })).sort((p, q) => q.midi - p.midi);
  }, [notes]);
  if (!notes.length) return <p className="hint">No held notes were found. A note is only named where the voice holds a steady pitch for at least a quarter of a second.</p>;
  const top = dist.map((v, i) => [v, i]).filter(([v]) => v > 0).sort((p, q) => q[0] - p[0]).slice(0, 3).map(([, i]) => NOTE_NAMES[i]);
  const maxTotal = Math.max(...rows.map(r => r.total));
  const list = top.length > 1 ? `${top.slice(0, -1).join(', ')} and ${top[top.length - 1]}` : top[0];
  return <div className="held">
    <div className="held-cols"><div>
    <p className="lead-line">Most of the held time is on <b>{list}</b>, in any octave.</p>
    <NoteColumns values={dist} labels={NOTE_NAMES} titles={NOTE_NAMES} ariaLabel={`Share of held time on each note name; most on ${list}.`} />
    </div><div>
    <h3 className="sub-head first">Each note held <span className="muted">{rows.length} different notes, high to low</span></h3>
    <ul className="hn-list">
      {rows.map(r => <li key={r.midi} className="hn-row">
        <span className="hn-note">{r.label}</span>
        <span className="hn-bar" aria-hidden><i style={{ width: `${Math.max(3, (r.total / maxTotal) * 100)}%` }} /></span>
        <span className="hn-meta">held {r.count === 1 ? 'once' : `${r.count} times`} · {fmt(r.total, 1)} s · {fmt(r.hz)} Hz</span>
        <span className={`hn-steady s-${steadyWord(r.steady).replace(/\s+/g, '-')}`}>{steadyWord(r.steady)}</span>
        <button className="hn-play" onClick={() => onPlay(r.best.start, r.best.end)} disabled={!canPlay} aria-label={`Play the longest ${r.label} (${fmt(r.best.end - r.best.start, 1)} s at ${fmtTime(r.best.start)})`} title="Play the longest one"><PlayIcon /></button>
      </li>)}
    </ul>
    </div></div>
    <details className="exact">
      <summary>Every held note ({notes.length})</summary>
      <div className="table-wrap"><table className="small"><thead><tr><th>When</th><th>Note</th><th>Pitch</th><th title="How far from the exact note, in hundredths of a note step (cents)">Off the note</th><th>Held for</th><th>Steadiness</th><th /></tr></thead><tbody>
        {notes.slice(0, 120).map((x, i) => <tr key={i}><td>{fmtTime(x.start)}</td><td><b>{x.name}{x.octave}</b></td><td>{fmt(x.hz, 1)} Hz</td><td>{x.cents >= 0 ? '+' : ''}{x.cents}¢</td><td>{fmt(x.end - x.start, 2)} s</td>
          <td>{steadyWord(x.stabilityCents)} <span className="muted">±{fmt(x.stabilityCents)}¢</span></td>
          <td><button className="btn xs" onClick={() => onPlay(x.start, x.end)} disabled={!canPlay} aria-label={`Play ${x.name}${x.octave} at ${fmtTime(x.start)}`}>▶</button></td></tr>)}
      </tbody></table>{notes.length > 120 && <p className="muted small">Showing the first 120 of {notes.length}.</p>}</div>
    </details>
    {a.transitions.length > 0 && <p className="small muted">Moves between notes: {a.transitions.length}, usually {stepsText(med(a.transitions.map(t => Math.abs(t.intervalSemis))))} apart; {fmt(a.control.smoothTransitionPct)}% glide rather than jump.</p>}
  </div>;
}

/** The file, settings and method behind every number on the page, folded away and in plain labels. */
export function TechRecord({ a }: { a: Analysis }) {
  const s = a.source, c = a.config, mm = Math.floor(s.durationSec / 60), ss = s.durationSec - mm * 60;
  return <details className="card tech-record">
    <summary><h2>Technical record</h2><span>The file, settings and method behind every number on this page</span></summary>
    <div className="kv wide small">
      <span>File</span><b title={s.fileName}>{s.fileName}</b>
      <span>Kind and size</span><b>{s.mimeType || 'unknown'} · {(s.sizeBytes / 1e6).toFixed(2)} MB{s.isVideo ? ' · sound taken from a video' : ''}</b>
      <span>Sound channels</span><b>{s.channels === 1 ? 'one (mono)' : `${s.channels}, mixed into one`}, read {s.analysisSampleRate.toLocaleString()} times a second</b>
      <span>Length</span><b>{mm ? `${mm} min ` : ''}{fmt(ss, 1)} s</b>
      <span>How pitch is read</span><b>every {c.hopMs} ms from {c.pitchWindowMs} ms of sound, between {c.fminHz} and {c.fmaxHz} Hz <em>(YIN candidates + Viterbi tracking; aperiodicity limit {c.maxAperiodicity})</em></b>
      <span>Clean-up</span><b>short octave slips fixed, bits under 40 ms dropped, lightly smoothed; gaps are never filled in <em>(3-point median)</em></b>
      <span>Sound picture</span><b>a slice every {c.specHopMs} ms <em>(STFT, Hann window of {c.specFftSize})</em></b>
      <span>Note-name tuning</span><b>A = {c.a4Hz} Hz</b>
      <span>Analysed</span><b>{new Date(a.createdAt).toLocaleString()}, in {(a.processingMs / 1000).toFixed(1)} s <em>(engine v{a.version})</em></b>
    </div>
  </details>;
}

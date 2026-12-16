import React, { useEffect, useMemo, useState } from 'react';
import { T as TH, rgba } from '../theme';
import { useApp, usePlayer, Stat, Empty, ChartToolbar, fmt, downloadBlob, safeName, profileLabel, Progress } from '../components/common';
import { TimeChart, Waveform, Spectrogram, NoteTimeline, Bars, View, Tool } from '../viz/charts';
import { C, fmtTime } from '../viz/draw';
import { db, Profile } from '../../store/db';
import { describeHz, NOTE_NAMES } from '../../dsp/notes';
import { decodeToMono, analyzeInWorker } from '../../audio/audio';
import { configFromSettings, EditProfile } from './Library';
import { referenceReportHTML } from '../../report/report';

// Plain-language explanations for the "i" buttons: what the number means and which way is better, technical name last.
export const EXPLAIN = {
  f0: 'How high or low this voice usually sits. Hz counts vibrations per second: a bigger number is a higher voice (men often 85–180 Hz, women and children 165–300 Hz). Moments with no clear pitch, such as silence, breaths or noise, are left out rather than guessed. (Technical name: median fundamental frequency, F0.)',
  note: 'The musical note closest to this voice\'s usual pitch, and how far from it (100¢ is one note step). Only a reference point for comparing voices: recitation has no "right" note.',
  range: 'From the lowest to the highest pitch this voice reaches, ignoring rare slips.',
  span: 'How far the melody travels between its lowest and highest pitch, in note steps (12 steps = one octave, like do to the next do). A bigger number means a wider melody.',
  stability: 'How steadily the voice holds its pitch from moment to moment. Smaller is steadier: under about 20¢ sounds very steady (100¢ is one note step).',
  heldVar: 'How much the pitch moves while a long vowel is held, as in a madd. Smaller is steadier.',
  jitter: 'Very small, fast shakes in the pitch while a note is held, usually not intended. Smaller is cleaner. (Technical name: jitter.)',
  endDrop: 'What usually happens to the pitch at the very end of a held note. A minus number means it drops at the end; near 0 means it stays level.',
  smooth: 'How often the voice glides from one note to the next instead of jumping. Higher means smoother.',
  vibrato: 'How many of the long held notes have a regular, gentle wave in the pitch (a vibrato).',
  phrase: 'Stretches of reciting between pauses. The second number is how long one stretch usually lasts.',
  pauses: 'Gaps between phrases. Short: under half a second. Breath-length: half a second to about 1.5 seconds. Longer gaps are breaks between sections.',
  centroid: 'Where the weight of the sound sits, from dark to bright. Higher sounds brighter. It depends a lot on the microphone, so only compare recordings made the same way. (Technical name: spectral centroid.)',
  bandwidth: 'How spread out the sound is around that point. Wider can sound fuller or rougher. (Technical name: spectral bandwidth.)',
  rolloff: 'The frequency below which almost all (85%) of the sound lies. Higher means more sparkle, or more hiss. (Technical name: spectral roll-off.)',
  flatness: 'From 0 to 1: near 0 the sound is a clear tone, like a sung note; near 1 it is like hiss or wind. (Technical name: spectral flatness.)',
  hnr: 'How clear the voice is compared with the breath and noise mixed into it. Higher means a clearer, ringing tone; lower means breathier or noisier. A rough estimate. (Technical name: harmonics-to-noise ratio.)',
  brightness: 'How much of the voice is in the high, bright part of the sound (above 1,500 Hz). Higher sounds brighter.',
  dyn: 'The difference between this voice\'s loud and soft moments. Bigger means more contrast in loudness.',
  loud: 'How much the loudness moves around while reciting. Small means very even.',
};

/** The audio-quality rating explained in plain words, with the reason for it. About the recording, never the recitation. */
export function qualityText(q: { rating: string; snrDb: number; clippingPct: number; voicedPct: number; backgroundMeasured?: boolean }) {
  const what = q.rating === 'good' ? 'Good: the voice is clear enough for every measurement here to be trusted.'
    : q.rating === 'fair' ? 'Fair: most measurements are fine, but small details may be less reliable.'
    : 'Poor: background sound, distortion or too little clear voice make the measurements less reliable.';
  const why = q.backgroundMeasured === false
    ? `This recording has almost no pauses, so background sound could not be measured; the rating goes by how clearly the pitch could be read (in ${Math.round(q.voicedPct)}% of the recording).`
    : !Number.isFinite(q.snrDb) ? '' : q.snrDb >= 25 ? 'The voice stands out clearly from the background.'
    : q.snrDb >= 15 ? 'The voice stands out from the background, but not by much.' : 'The background is almost as loud as the voice.';
  const clip = q.clippingPct > 0.05 ? ' Some moments were too loud for the microphone and got distorted (clipping).' : '';
  return `${what} ${why}${clip} This is about the recording, not the recitation.`;
}


export function AnalysisPage() {
  const { profiles, nav, go, settings, reload, toast } = useApp();
  const [id, setId] = useState(nav.profileId ?? profiles[0]?.id);
  useEffect(() => { if (nav.profileId) setId(nav.profileId); }, [nav.profileId]);
  useEffect(() => { if (!id && profiles[0]) setId(profiles[0].id); }, [profiles, id]);
  const p = profiles.find(x => x.id === id);
  if (!p) return <div className="page"><header className="page-head"><h1>Reference Voice Analysis</h1></header><Empty title="Nothing to analyse yet"><button className="btn primary" onClick={() => go({ page: 'library' })}>Import a recording</button></Empty></div>;
  return <ProfileAnalysis key={p.id} p={p} profiles={profiles} setId={setId} />;
}

function ProfileAnalysis({ p, profiles, setId }: { p: Profile; profiles: Profile[]; setId: (s: string) => void }) {
  const { go, settings, reload, toast } = useApp(); const a = p.analysis; const dur = a.source.durationSec;
  const [blob, setBlob] = useState<Blob | null>(null); const player = usePlayer(blob);
  const [view, setView] = useState<View>({ t0: 0, t1: dur }); const [tool, setTool] = useState<Tool>('pan');
  const [sel, setSel] = useState<View | null>(null); const [maxHz, setMaxHz] = useState(settings.spectroMaxHz);
  const [editing, setEditing] = useState(false); const [overlay, setOverlay] = useState(true); const [noteScale, setNoteScale] = useState(true);
  const [reanalysing, setRe] = useState<{ stage: string; fraction: number; cancel: () => void } | null>(null);
  useEffect(() => { if (p.audioId) db.getBlob(p.audioId).then(setBlob); }, [p.audioId]);

  const yRange = useMemo<[number, number]>(() => { const lo = Number.isFinite(a.pitch.p2) ? a.pitch.p2 / 1.25 : 60, hi = Number.isFinite(a.pitch.p98) ? a.pitch.p98 * 1.25 : 600; return [Math.max(40, lo), Math.min(2000, hi)]; }, [a]);
  // stretches with no pitch kept: silence, breaths, unvoiced consonants and anything too aperiodic to measure
  const unvoiced = useMemo(() => {
    const out: { t0: number; t1: number; color: string }[] = []; const f = a.frames.f0, hop = a.frames.hopSec; let st = -1;
    for (let i = 0; i <= f.length; i++) { const un = i < f.length && !Number.isFinite(f[i]); if (un && st < 0) st = i; else if (!un && st >= 0) { out.push({ t0: st * hop, t1: i * hop, color: rgba(TH.neutral, 0.18) }); st = -1; } }
    return out;
  }, [a]);
  const bands = useMemo(() => {
    const b = a.sustained.map(s => ({ t0: s.start, t1: s.end, color: C.sustained }));
    // active-but-unpitched frames (consonants, breath, noise)
    const thr = a.quality.noiseFloorDb + 8; let st = -1; const hop = a.frames.hopSec;
    for (let i = 0; i <= a.frames.f0.length; i++) {
      const un = i < a.frames.f0.length && !Number.isFinite(a.frames.f0[i]) && a.frames.rmsDb[i] > thr;
      if (un && st < 0) st = i; else if (!un && st >= 0) { if (i - st >= 3) b.push({ t0: st * hop, t1: i * hop, color: rgba(TH.neutral, 0.08) }); st = -1; }
    }
    return b;
  }, [a]);
  const playheads = [{ t: player.time, color: C.head }];
  const tp = { view, onView: setView, duration: dur, tool, selection: sel, onSelect: setSel, onSeek: (t: number) => player.seek(t) };
  const noteDist = useMemo(() => { const c = new Array(12).fill(0); let tot = 0; for (const n of a.notes) { const k = Math.round(n.midi) % 12; const d = n.end - n.start; c[k] += d; tot += d; } return NOTE_NAMES.map((name, i) => ({ label: name, value: tot ? (c[i] / tot) * 100 : 0 })); }, [a]);
  const hist = a.pitch.histogram; const transcriptLines = p.transcript.split('\n').map(s => s.trim()).filter(Boolean);
  const med = Number.isFinite(a.pitch.median) ? describeHz(a.pitch.median, a.config.a4Hz) : null;

  const reanalyse = async () => {
    if (!blob) return; const cfg = configFromSettings(settings);
    try {
      setRe({ stage: 'Decoding', fraction: 0, cancel: () => {} });
      const d = await decodeToMono(await blob.arrayBuffer(), cfg.sampleRate);
      const job = analyzeInWorker(d.samples, a.source, cfg, (stage, fraction) => setRe({ stage, fraction, cancel: job.cancel }));
      const na = await job.promise; await db.put('profiles', { ...p, analysis: na }); await reload(); toast('Re-analysed with current settings', 'good');
    } catch (e: any) { if (e?.name !== 'AbortError') toast(`Re-analysis failed: ${e?.message || e}`, 'warn'); } finally { setRe(null); }
  };
  const savePhraseMeta = async (k: 'transcriptMap' | 'sectionNames', idx: number, v: any) => { await db.put('profiles', { ...p, [k]: { ...p[k], [idx]: v } }); await reload(); };

  return (
    <div className="page">
      <header className="page-head"><div><h1>Reference Voice Analysis</h1>
        <select className="big-select" value={p.id} onChange={e => setId(e.target.value)} aria-label="Profile">{profiles.map(x => <option key={x.id} value={x.id}>{x.kind === 'user' ? '🎙 ' : ''}{profileLabel(x)}</option>)}</select></div>
        <div className="actions">
          <button className="btn primary" onClick={() => go({ page: 'training', profileId: p.id, section: sel ? { start: sel.t0, end: sel.t1 } : null })} disabled={p.kind !== 'reference'}>Train against {sel ? 'selection' : 'this'}</button>
          <button className="btn" onClick={() => setEditing(true)}>Edit details</button>
          <button className="btn" onClick={() => downloadBlob(new Blob([referenceReportHTML(p)], { type: 'text/html' }), `${safeName(profileLabel(p))} voice profile.html`)}>Export report</button>
          <button className="btn ghost" onClick={reanalyse} disabled={!blob || !!reanalysing} title="Run the analysis again with the parameters in Settings">Re-analyse</button>
        </div></header>
      {reanalysing && <Progress {...reanalysing} onCancel={reanalysing.cancel} />}
      {(a.quality.notes.length > 0 || a.confidence.level !== 'high') && <div className={`banner ${a.confidence.level === 'low' ? 'warn' : 'info'}`}><b>Processing confidence: {a.confidence.level}.</b> {[...a.quality.notes, ...a.confidence.reasons].join(' ')}</div>}

      <section className="grid stats">
        <Stat label="Typical pitch" value={fmt(a.pitch.median)} unit=" Hz" hint={EXPLAIN.f0} />
        <Stat label="Nearest note" value={med ? `${med.label}` : '—'} unit={med ? ` ${med.cents >= 0 ? '+' : ''}${med.cents}¢` : ''} hint={EXPLAIN.note} />
        <Stat label="Range" value={`${fmt(a.pitch.p2)}–${fmt(a.pitch.p98)}`} unit=" Hz" hint={EXPLAIN.range} />
        <Stat label="Range in notes" value={fmt(a.pitch.robustRangeSemis, 1)} unit=" steps" hint={EXPLAIN.span} />
        <Stat label="Stability" value={fmt(a.control.stabilityCents)} unit="¢" hint={EXPLAIN.stability} />
        <Stat label="Audio quality" value={a.quality.rating} hint={qualityText(a.quality)} tone={a.quality.rating === 'poor' ? 'warn' : undefined} />
      </section>

      <section className="card viz">
        <ChartToolbar tool={tool} setTool={setTool} view={view} setView={setView} duration={dur} selection={sel} setSelection={setSel} player={blob ? player : undefined}
          extra={<div className="seg"><label className="chk"><input type="checkbox" checked={overlay} onChange={e => setOverlay(e.target.checked)} /> F0 on spectrogram</label><label className="chk" title="Rows spaced by pitch (like the note axis of the pitch chart) instead of evenly by Hz"><input type="checkbox" checked={noteScale} onChange={e => setNoteScale(e.target.checked)} data-testid="note-scale" /> Note scale</label><select value={maxHz} onChange={e => setMaxHz(+e.target.value)} aria-label="Spectrogram range">{[2000, 4000, 8000].map(v => <option key={v} value={v}>0–{v / 1000} kHz</option>)}</select></div>} />
        {!blob && <div className="hint">This profile was imported from JSON, so there is no audio to play. Charts and statistics are still available.</div>}
        <div className="viz-label">Waveform</div>
        <Waveform {...tp} peaks={a.peaks} color={C.ref} label="Reference" playheads={playheads} />
        <div className="viz-label">Pitch contour (F0, Hz · log scale) <span className="legend"><i style={{ background: C.sustained, outline: `1px solid ${C.ref}` }} /> sustained <i style={{ background: rgba(TH.neutral, 0.22) }} /> voiced-but-unpitched / noise <i className="dash" style={{ borderColor: C.warn }} /> high/low region</span></div>
        <TimeChart {...tp} ariaLabel="Pitch contour" height={260} spec={{ yMode: 'logHz', yRange, noteAxis: true, a4: a.config.a4Hz, yLabel: 'F0 (Hz)', yUnit: ' Hz', bands, playheads,
          series: [{ values: a.frames.f0, t0: 0, hop: a.frames.hopSec, color: C.ref, label: 'F0', width: 1.8 }],
          hLines: [{ y: a.pitch.p85, color: C.warn, label: 'high region (85th pct)' }, { y: a.pitch.p15, color: C.accent, label: 'low region (15th pct)' }] }} />
        <div className="viz-label">Pitch confidence (1 − YIN aperiodicity) <span className="legend"><i style={{ background: rgba(TH.neutral, 0.18) }} /> no pitch kept (silence, breath, unvoiced consonants) <i className="dash" style={{ borderColor: C.warn }} /> voicing threshold</span></div>
        <TimeChart {...tp} ariaLabel="Pitch confidence and voiced regions" height={110} spec={{ yMode: 'linear', yRange: [0, 1], yLabel: 'confidence', bands: unvoiced, playheads,
          series: [{ values: a.frames.conf, t0: 0, hop: a.frames.hopSec, color: C.ref, label: 'confidence', width: 1.2 }],
          hLines: [{ y: 1 - a.config.maxAperiodicity, color: C.warn, label: 'voicing threshold' }] }} />
        <div className="viz-label">Musical note timeline — click a note to hear it</div>
        {a.notes.length ? <NoteTimeline {...tp} notes={a.notes} color={C.ref} playheads={playheads} onPlayNote={n => player.play(n.start, n.end)} /> : <div className="hint">No stable notes detected. Notes are only assigned to steady, clearly pitched segments.</div>}
        <div className="viz-label">Spectrogram{noteScale ? ' (note scale: a dotted line at every C; low notes look soft because the frequency bins there are wider than a semitone)' : ''}</div>
        {a.spectrogram ? <Spectrogram {...tp} spec={a.spectrogram} maxHz={maxHz} noteScale={noteScale} a4={a.config.a4Hz} label="Reference" playheads={playheads} overlayF0={overlay ? { values: a.frames.f0, hop: a.frames.hopSec, color: rgba(TH.user, 0.95) } : undefined} /> : <div className="hint">Spectrogram not stored in imported JSON profiles.</div>}
        <div className="viz-label">Energy contour (RMS, dBFS)</div>
        <TimeChart {...tp} ariaLabel="Energy contour" height={120} spec={{ yMode: 'linear', yRange: [Math.max(-90, a.quality.noiseFloorDb - 6), Math.min(0, a.quality.speechLevelDb + 8)], yLabel: 'dBFS', yUnit: ' dB', playheads, series: [{ values: a.frames.rmsDb, t0: 0, hop: a.frames.hopSec, color: C.accent, label: 'Level', width: 1.2 }] }} />
      </section>

      <div className="grid two">
        <section className="card"><h2>Fundamental frequency</h2>
          <div className="kv wide">
            <span>Minimum / maximum</span><b>{fmt(a.pitch.min)} / {fmt(a.pitch.max)} Hz</b>
            <span>2nd–98th percentile</span><b>{fmt(a.pitch.p2)} – {fmt(a.pitch.p98)} Hz</b>
            <span>Mean / median</span><b>{fmt(a.pitch.mean)} / {fmt(a.pitch.median)} Hz</b>
            <span>Full / robust range</span><b>{fmt(a.pitch.rangeSemis, 1)} / {fmt(a.pitch.robustRangeSemis, 1)} semitones</b>
            <span>Spread (std)</span><b>{fmt(a.pitch.stdSemis, 2)} semitones</b>
            <span>High / low region thresholds</span><b>≥ {fmt(a.pitch.p85)} Hz / ≤ {fmt(a.pitch.p15)} Hz</b>
            <span>Voiced analysed frames</span><b>{a.pitch.voicedFrames} ({fmt(a.quality.voicedPct)}%)</b>
          </div>
          <h3>Pitch distribution <span className="muted">(time per semitone)</span></h3>
          <Bars ariaLabel="Pitch distribution histogram" data={hist.counts.map((c, i) => { const d = describeHz(440 * 2 ** ((hist.midiStart + i - 69) / 12)); return { label: d.label, value: (c * a.frames.hopSec) }; })} unit=" s" />
          <div className="axis-labels"><span>{describeHz(440 * 2 ** ((hist.midiStart - 69) / 12)).label}</span><span>{describeHz(440 * 2 ** ((hist.midiStart + hist.counts.length - 1 - 69) / 12)).label}</span></div>
        </section>
        <section className="card"><h2>Musical notes <span className="muted">(analytical reference)</span></h2>
          <p className="muted small">Western note names are a measuring aid only. They are not a religious judgement or a prescribed target for recitation. Notes are assigned only to steady, confident segments (≥250 ms within ±60 cents).</p>
          <Bars ariaLabel="Relative note distribution" data={noteDist} color={C.accent} unit="%" />
          <div className="axis-labels">{NOTE_NAMES.map(n => <span key={n}>{n}</span>)}</div>
          <div className="table-wrap"><table><thead><tr><th>Start</th><th>Note</th><th>Hz</th><th>Cents</th><th>Dur.</th><th>Steadiness</th><th></th></tr></thead><tbody>
            {a.notes.slice(0, 60).map((n, i) => <tr key={i}><td>{fmtTime(n.start)}</td><td>{n.name}{n.octave}</td><td>{fmt(n.hz, 1)}</td><td>{n.cents >= 0 ? '+' : ''}{n.cents}</td><td>{fmt(n.end - n.start, 2)} s</td><td>±{fmt(n.stabilityCents)}¢</td><td><button className="btn xs" onClick={() => player.play(n.start, n.end)} disabled={!blob} aria-label={`Play note at ${fmtTime(n.start)}`}>▶</button></td></tr>)}
          </tbody></table>{a.notes.length > 60 && <div className="muted small">Showing 60 of {a.notes.length} notes.</div>}</div>
          {a.transitions.length > 0 && <p className="small">Transitions: {a.transitions.length} connected moves, median interval {fmt(median(a.transitions.map(t => Math.abs(t.intervalSemis))), 1)} st, {fmt(a.control.smoothTransitionPct)}% smooth.</p>}
        </section>
        <section className="card"><h2>Vocal control</h2>
          <div className="grid stats compact">
            <Stat label="Local stability" value={fmt(a.control.stabilityCents)} unit="¢" hint={EXPLAIN.stability} />
            <Stat label="Held-note variability" value={fmt(a.control.sustainedStdCents)} unit="¢" hint={EXPLAIN.heldVar} />
            <Stat label="Tiny wobbles" value={fmt(a.control.jitterCents, 1)} unit="¢" hint={EXPLAIN.jitter} />
            <Stat label="End-of-note change" value={fmt(a.control.endDropCents)} unit="¢" hint={EXPLAIN.endDrop} />
            <Stat label="Smooth transitions" value={fmt(a.control.smoothTransitionPct)} unit="%" hint={EXPLAIN.smooth} />
            <Stat label="Vibrato on held notes" value={fmt(a.control.vibratoPresentPct)} unit="%" hint={`${EXPLAIN.vibrato}${Number.isFinite(a.control.vibratoRateHz) ? ` In this voice the wave goes up and down about ${fmt(a.control.vibratoRateHz, 1)} times a second, by about ${fmt(a.control.vibratoExtentCents)}¢.` : ''}`} />
            <Stat label="Phrases" value={`${a.control.phraseCount}`} unit={` · ${fmt(a.control.phraseMeanSec, 1)} s avg`} hint={EXPLAIN.phrase} />
            <Stat label="Pauses" value={`${a.control.pauseCount}`} unit={` · ${a.control.breathPauseCount} breath-length`} hint={EXPLAIN.pauses} />
          </div>
        </section>
        <section className="card"><h2>Tone & texture <span className="muted">(measured)</span></h2>
          <div className="grid stats compact">
            <Stat label="Tone centre" value={fmt(a.timbre.centroidHz)} unit=" Hz" hint={EXPLAIN.centroid} />
            <Stat label="Tone spread" value={fmt(a.timbre.bandwidthHz)} unit=" Hz" hint={EXPLAIN.bandwidth} />
            <Stat label="Upper tone limit" value={fmt(a.timbre.rolloffHz)} unit=" Hz" hint={EXPLAIN.rolloff} />
            <Stat label="Tone or hiss" value={fmt(a.timbre.flatness, 3)} hint={EXPLAIN.flatness} />
            <Stat label="Voice clarity" value={fmt(a.timbre.hnrDb, 1)} unit=" dB" hint={EXPLAIN.hnr} />
            <Stat label="Brightness" value={fmt(a.timbre.brightness * 100)} unit="%" hint={EXPLAIN.brightness} />
            <Stat label="Dynamic range" value={fmt(a.timbre.dynamicRangeDb, 1)} unit=" dB" hint={EXPLAIN.dyn} />
            <Stat label="Loudness variation" value={fmt(a.timbre.loudnessStdDb, 1)} unit=" dB" hint={EXPLAIN.loud} />
          </div>
          <h3>Spectral energy distribution</h3>
          {a.timbre.bandEnergy.map(b => <div className="hbar" key={b.label}><span>{b.label}</span><div><i style={{ width: `${Math.min(100, b.pct)}%` }} /></div><b>{fmt(b.pct, 1)}%</b></div>)}
          <p className="muted small">Words like warmth, richness or softness are subjective impressions and are not measured here. Microphone and room affect these figures strongly, so compare recordings made with the same setup.</p>
        </section>
      </div>

      <section className="card"><h2>Phrases & pauses <span className="muted">({a.phrases.length} phrases)</span></h2>
        <div className="table-wrap"><table><thead><tr><th>#</th><th>Section name</th><th>Time</th><th>Duration</th><th>Median</th><th>Range</th><th>Level</th>{transcriptLines.length > 0 && <th>Transcript line</th>}<th></th></tr></thead><tbody>
          {a.phrases.map((ph, i) => { const d = Number.isFinite(ph.medianHz) ? describeHz(ph.medianHz, a.config.a4Hz) : null; const li = p.transcriptMap[i] ?? (i < transcriptLines.length ? i : -1);
            return <tr key={i}><td>{i + 1}</td><td><input className="inline" defaultValue={p.sectionNames[i] ?? ''} placeholder="—" onBlur={e => e.target.value !== (p.sectionNames[i] ?? '') && savePhraseMeta('sectionNames', i, e.target.value)} aria-label={`Name for phrase ${i + 1}`} /></td>
              <td>{fmtTime(ph.start)}–{fmtTime(ph.end)}</td><td>{fmt(ph.duration, 2)} s</td><td>{fmt(ph.medianHz)} Hz {d && <span className="muted">{d.label}</span>}</td><td>{fmt(ph.rangeSemis, 1)} st</td><td>{fmt(ph.meanDb)} dB</td>
              {transcriptLines.length > 0 && <td><select dir="rtl" className="arabic" value={li} onChange={e => savePhraseMeta('transcriptMap', i, +e.target.value)} aria-label={`Transcript line for phrase ${i + 1}`}><option value={-1}>—</option>{transcriptLines.map((l, k) => <option key={k} value={k}>{l.slice(0, 40)}</option>)}</select></td>}
              <td className="nowrap"><button className="btn xs" disabled={!blob} onClick={() => player.play(ph.start, ph.end)} aria-label={`Play phrase ${i + 1}`}>▶</button> <button className="btn xs" onClick={() => { setSel({ t0: ph.start, t1: ph.end }); setView({ t0: Math.max(0, ph.start - 0.3), t1: Math.min(dur, ph.end + 0.3) }); }}>Focus</button> {p.kind === 'reference' && <button className="btn xs" onClick={() => go({ page: 'training', profileId: p.id, section: { start: ph.start, end: ph.end } })}>Train</button>}</td></tr>; })}
        </tbody></table></div>
        <p className="small">Pauses: {(['short', 'breath', 'section'] as const).map(k => `${a.pauses.filter(x => x.kind === k).length} ${k}`).join(' · ')}; mean {fmt(a.control.pauseMeanSec, 2)} s. Phrase length variation (CV) {fmt(a.control.phraseCv, 2)}.</p>
      </section>

      <div className="grid two">
        <section className="card"><h2>Pitch-class profile <span className="badge explore">exploratory</span></h2>
          <p className="muted small">Time spent on each quarter-tone pitch class, independent of octave. It can help a knowledgeable listener discuss scale material. The app does not classify maqam automatically, because that needs musical context and expertise this measurement cannot provide.</p>
          <Bars ariaLabel="Quarter-tone pitch-class histogram" data={a.pitch.pitchClass24.map((v, i) => ({ label: `${NOTE_NAMES[Math.floor(i / 2)]}${i % 2 ? '+¼' : ''}`, value: v * 100 }))} color={C.accent} unit="%" />
          <div className="axis-labels">{NOTE_NAMES.map(n => <span key={n}>{n}</span>)}</div>
          <p className="small">Expert maqam label: <b>{p.maqamLabel || 'not set'}</b> <button className="btn xs ghost" onClick={() => setEditing(true)}>Edit</button></p>
        </section>
        <section className="card"><h2>Processing record</h2>
          <p className="muted small">Every number on this page can be traced to this file and these settings.</p>
          <div className="kv wide small">
            <span>Source file</span><b>{a.source.fileName}</b><span>Type / size</span><b>{a.source.mimeType} · {(a.source.sizeBytes / 1e6).toFixed(2)} MB{a.source.isVideo ? ' · audio extracted from video' : ''}</b>
            <span>Channels → analysis</span><b>{a.source.channels} → mono @ {a.source.analysisSampleRate} Hz</b><span>Duration</span><b>{fmt(a.source.durationSec, 2)} s</b>
            <span>Pitch method</span><b>YIN candidates + Viterbi tracking, {a.config.pitchWindowMs} ms window, hop {a.config.hopMs} ms, max aperiodicity {a.config.maxAperiodicity}, {a.config.fminHz}–{a.config.fmaxHz} Hz</b>
            <span>Post-processing</span><b>short octave-off fragments repaired, 40 ms minimum voiced run, 3-point median; no interpolation across gaps</b>
            <span>Spectrogram</span><b>STFT, Hann {a.config.specFftSize}, hop {a.config.specHopMs} ms</b><span>Tuning</span><b>A4 = {a.config.a4Hz} Hz</b>
            <span>Analysed</span><b>{new Date(a.createdAt).toLocaleString()} in {(a.processingMs / 1000).toFixed(1)} s · engine v{a.version}</b>
          </div>
        </section>
      </div>
      {editing && <EditProfile p={p} onClose={() => setEditing(false)} onSave={async np => { await db.put('profiles', np); await reload(); setEditing(false); }} categories={Array.from(new Set(profiles.map(x => x.category)))} />}
    </div>
  );
}

function median(v: number[]) { const s = v.slice().sort((a, b) => a - b); return s.length ? s[s.length >> 1] : NaN; }

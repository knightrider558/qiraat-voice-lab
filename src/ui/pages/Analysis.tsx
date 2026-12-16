import React, { useEffect, useMemo, useState } from 'react';
import { T as TH, rgba } from '../theme';
import { useApp, usePlayer, Stat, Empty, ChartToolbar, fmt, downloadBlob, safeName, profileLabel, Progress, Picker, PickOption } from '../components/common';
import { TimeChart, Waveform, Spectrogram, NoteTimeline, View, Tool } from '../viz/charts';
import { PitchRange, HeldNotes, NoteColumns, TechRecord } from './VoiceCards';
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
  if (!p) return <div className="page"><header className="page-head"><h1>Voice details</h1></header><Empty title="Nothing to analyse yet"><button className="btn primary" onClick={() => go({ page: 'library' })}>Import a recording</button></Empty></div>;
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
  const transcriptLines = p.transcript.split('\n').map(s => s.trim()).filter(Boolean);
  const med = Number.isFinite(a.pitch.median) ? describeHz(a.pitch.median, a.config.a4Hz) : null;

  const reanalyse = async () => {
    if (!blob) return; const cfg = configFromSettings(settings);
    try {
      setRe({ stage: 'Decoding', fraction: 0, cancel: () => {} });
      const d = await decodeToMono(await blob.arrayBuffer(), cfg.sampleRate);
      const job = analyzeInWorker(d.samples, a.source, cfg, (stage, fraction) => setRe({ stage, fraction, cancel: job.cancel }));
      const na = await job.promise; await db.put('profiles', { ...p, analysis: na }); await reload(); toast('Analysed again with your current settings', 'good');
    } catch (e: any) { if (e?.name !== 'AbortError') toast(`Re-analysis failed: ${e?.message || e}`, 'warn'); } finally { setRe(null); }
  };
  const savePhraseMeta = async (k: 'transcriptMap' | 'sectionNames', idx: number, v: any) => { await db.put('profiles', { ...p, [k]: { ...p[k], [idx]: v } }); await reload(); };

  return (
    <div className="page">
      <header className="page-head"><div className="voice-head"><h1>Voice details</h1>
        <Picker value={p.id} onChange={setId} label="Voice to look at" testid="voice-picker" options={voiceOptions(profiles)} /></div>
        <div className="actions">
          <button className="btn primary" onClick={() => go({ page: 'training', profileId: p.id, section: sel ? { start: sel.t0, end: sel.t1 } : null })} disabled={p.kind !== 'reference'}>Train against {sel ? 'selection' : 'this'}</button>
          <button className="btn" onClick={() => setEditing(true)}>Edit details</button>
          <button className="btn" onClick={() => downloadBlob(new Blob([referenceReportHTML(p)], { type: 'text/html' }), `${safeName(profileLabel(p))} voice profile.html`)}>Export report</button>
          <button className="btn ghost" onClick={reanalyse} disabled={!blob || !!reanalysing} title="Run the analysis again using Settings → Your voice">Analyse again</button>
        </div></header>
      {reanalysing && <Progress {...reanalysing} onCancel={reanalysing.cancel} />}
      {(a.quality.notes.length > 0 || a.confidence.level !== 'high') && <div className={`banner ${a.confidence.level === 'low' ? 'warn' : 'info'}`}><b>How sure these readings are: {a.confidence.level}.</b> {[...a.quality.notes, ...a.confidence.reasons].join(' ')}</div>}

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
          extra={<div className="seg"><label className="chk"><input type="checkbox" checked={overlay} onChange={e => setOverlay(e.target.checked)} /> Pitch line on the sound picture</label><label className="chk" title="Rows spaced by pitch (like the note axis of the pitch chart) instead of evenly by Hz"><input type="checkbox" checked={noteScale} onChange={e => setNoteScale(e.target.checked)} data-testid="note-scale" /> Note scale</label><select value={maxHz} onChange={e => setMaxHz(+e.target.value)} aria-label="Spectrogram range">{[2000, 4000, 8000].map(v => <option key={v} value={v}>0–{v / 1000} kHz</option>)}</select></div>} />
        {!blob && <div className="hint">This profile was imported from JSON, so there is no audio to play. Charts and statistics are still available.</div>}
        <div className="viz-label">Sound wave</div>
        <Waveform {...tp} peaks={a.peaks} color={C.ref} label="Reference" playheads={playheads} />
        <div className="viz-label">Pitch line: how high the voice is <span className="muted">(F0)</span> <span className="legend"><i style={{ background: C.sustained, outline: `1px solid ${C.ref}` }} /> held note <i style={{ background: rgba(TH.neutral, 0.22) }} /> sound without a clear pitch <i className="dash" style={{ borderColor: C.warn }} /> high / low voice lines</span></div>
        <TimeChart {...tp} ariaLabel="Pitch contour" height={260} spec={{ yMode: 'logHz', yRange, noteAxis: true, a4: a.config.a4Hz, yLabel: 'Hz', yUnit: ' Hz', bands, playheads,
          series: [{ values: a.frames.f0, t0: 0, hop: a.frames.hopSec, color: C.ref, label: 'F0', width: 1.8 }],
          hLines: [{ y: a.pitch.p85, color: C.warn, label: 'high voice' }, { y: a.pitch.p15, color: C.accent, label: 'low voice' }] }} />
        <div className="viz-label">How sure the pitch reading is <span className="muted">(1 − YIN aperiodicity)</span> <span className="legend"><i style={{ background: rgba(TH.neutral, 0.18) }} /> no pitch kept (silence, breath, consonants) <i className="dash" style={{ borderColor: C.warn }} /> needed to count as voice</span></div>
        <TimeChart {...tp} ariaLabel="Pitch confidence and voiced regions" height={110} spec={{ yMode: 'linear', yRange: [0, 1], yLabel: 'sure', bands: unvoiced, playheads,
          series: [{ values: a.frames.conf, t0: 0, hop: a.frames.hopSec, color: C.ref, label: 'confidence', width: 1.2 }],
          hLines: [{ y: 1 - a.config.maxAperiodicity, color: C.warn, label: 'needed to count as voice' }] }} />
        <div className="viz-label">Held notes over time: click one to hear it</div>
        {a.notes.length ? <NoteTimeline {...tp} notes={a.notes} color={C.ref} playheads={playheads} onPlayNote={n => player.play(n.start, n.end)} /> : <div className="hint">No held notes were found. A note is only named where the voice holds a steady pitch.</div>}
        <div className="viz-label">Sound picture: brighter means louder at that pitch <span className="muted">(spectrogram)</span>{noteScale ? <span className="muted"> · a dotted line marks every C; low notes look blurry, which is normal</span> : null}</div>
        {a.spectrogram ? <Spectrogram {...tp} spec={a.spectrogram} maxHz={maxHz} noteScale={noteScale} a4={a.config.a4Hz} label="Reference" playheads={playheads} overlayF0={overlay ? { values: a.frames.f0, hop: a.frames.hopSec, color: rgba(TH.user, 0.95) } : undefined} /> : <div className="hint">Spectrogram not stored in imported JSON profiles.</div>}
        <div className="viz-label">Loudness <span className="muted">(RMS level, dBFS)</span></div>
        <TimeChart {...tp} ariaLabel="Energy contour" height={120} spec={{ yMode: 'linear', yRange: [Math.max(-90, a.quality.noiseFloorDb - 6), Math.min(0, a.quality.speechLevelDb + 8)], yLabel: 'dB', yUnit: ' dB', playheads, series: [{ values: a.frames.rmsDb, t0: 0, hop: a.frames.hopSec, color: C.accent, label: 'Level', width: 1.2 }] }} />
      </section>

      <div className="voice-stack">
        <section className="card"><h2>How high or low the voice sits</h2><PitchRange a={a} /></section>
        <section className="card"><h2>Notes the voice holds <span className="muted">(a measuring aid)</span></h2>
          <p className="muted small">Note names are only a way to describe pitch. They are not a religious judgement or a target for recitation.</p>
          <HeldNotes a={a} onPlay={(t0, t1) => player.play(t0, t1)} canPlay={!!blob} /></section>
        <section className="card"><h2>How the voice is controlled</h2>
          <div className="grid stats compact four">
            <Stat label="Steadiness" value={fmt(a.control.stabilityCents)} unit="¢" hint={EXPLAIN.stability} />
            <Stat label="Steadiness on long notes" value={fmt(a.control.sustainedStdCents)} unit="¢" hint={EXPLAIN.heldVar} />
            <Stat label="Tiny wobbles" value={fmt(a.control.jitterCents, 1)} unit="¢" hint={EXPLAIN.jitter} />
            <Stat label="End-of-note change" value={fmt(a.control.endDropCents)} unit="¢" hint={EXPLAIN.endDrop} />
            <Stat label="Smooth transitions" value={fmt(a.control.smoothTransitionPct)} unit="%" hint={EXPLAIN.smooth} />
            <Stat label="Vibrato on held notes" value={fmt(a.control.vibratoPresentPct)} unit="%" hint={`${EXPLAIN.vibrato}${Number.isFinite(a.control.vibratoRateHz) ? ` In this voice the wave goes up and down about ${fmt(a.control.vibratoRateHz, 1)} times a second, by about ${fmt(a.control.vibratoExtentCents)}¢.` : ''}`} />
            <Stat label="Phrases" value={`${a.control.phraseCount}`} unit={` · ${fmt(a.control.phraseMeanSec, 1)} s avg`} hint={EXPLAIN.phrase} />
            <Stat label="Pauses" value={`${a.control.pauseCount}`} unit={` · ${a.control.breathPauseCount} breath-length`} hint={EXPLAIN.pauses} />
          </div>
        </section>
        <section className="card"><h2>Tone of the voice <span className="muted">(measured)</span></h2>
          <div className="tone-body"><div className="grid stats compact four">
            <Stat label="Tone centre" value={fmt(a.timbre.centroidHz)} unit=" Hz" hint={EXPLAIN.centroid} />
            <Stat label="Tone spread" value={fmt(a.timbre.bandwidthHz)} unit=" Hz" hint={EXPLAIN.bandwidth} />
            <Stat label="Upper tone limit" value={fmt(a.timbre.rolloffHz)} unit=" Hz" hint={EXPLAIN.rolloff} />
            <Stat label="Tone or hiss" value={fmt(a.timbre.flatness, 3)} hint={EXPLAIN.flatness} />
            <Stat label="Voice clarity" value={fmt(a.timbre.hnrDb, 1)} unit=" dB" hint={EXPLAIN.hnr} />
            <Stat label="Brightness" value={fmt(a.timbre.brightness * 100)} unit="%" hint={EXPLAIN.brightness} />
            <Stat label="Dynamic range" value={fmt(a.timbre.dynamicRangeDb, 1)} unit=" dB" hint={EXPLAIN.dyn} />
            <Stat label="Loudness variation" value={fmt(a.timbre.loudnessStdDb, 1)} unit=" dB" hint={EXPLAIN.loud} />
          </div>
          <div className="tone-energy"><h3>Where the sound's energy sits, low to high <span className="muted">(spectral energy)</span></h3>{a.timbre.bandEnergy.map(b => <div className="hbar" key={b.label}><span>{b.label}</span><div><i style={{ width: `${Math.min(100, b.pct)}%` }} /></div><b>{fmt(b.pct, 1)}%</b></div>)}</div></div>
          <p className="muted small">Words like warmth, richness or softness are subjective impressions and are not measured here. Microphone and room affect these figures strongly, so compare recordings made with the same setup.</p>
        </section>
      </div>

      <section className="card"><h2>Phrases and pauses <span className="muted">({a.phrases.length} phrases)</span></h2>
        <div className="table-wrap"><table><thead><tr><th>#</th><th>Your name for it</th><th>When</th><th>Length</th><th>Typical pitch</th><th>Travels</th><th>Loudness</th>{transcriptLines.length > 0 && <th>Transcript line</th>}<th></th></tr></thead><tbody>
          {a.phrases.map((ph, i) => { const d = Number.isFinite(ph.medianHz) ? describeHz(ph.medianHz, a.config.a4Hz) : null; const li = p.transcriptMap[i] ?? (i < transcriptLines.length ? i : -1);
            return <tr key={i}><td>{i + 1}</td><td><input className="inline" defaultValue={p.sectionNames[i] ?? ''} placeholder="—" onBlur={e => e.target.value !== (p.sectionNames[i] ?? '') && savePhraseMeta('sectionNames', i, e.target.value)} aria-label={`Name for phrase ${i + 1}`} /></td>
              <td>{fmtTime(ph.start)}–{fmtTime(ph.end)}</td><td>{fmt(ph.duration, 2)} s</td><td>{fmt(ph.medianHz)} Hz {d && <span className="muted">{d.label}</span>}</td><td>{fmt(ph.rangeSemis, 1)} steps</td><td>{fmt(ph.meanDb)} dB</td>
              {transcriptLines.length > 0 && <td><select dir="rtl" className="arabic" value={li} onChange={e => savePhraseMeta('transcriptMap', i, +e.target.value)} aria-label={`Transcript line for phrase ${i + 1}`}><option value={-1}>—</option>{transcriptLines.map((l, k) => <option key={k} value={k}>{l.slice(0, 40)}</option>)}</select></td>}
              <td className="nowrap"><button className="btn xs" disabled={!blob} onClick={() => player.play(ph.start, ph.end)} aria-label={`Play phrase ${i + 1}`}>▶</button> <button className="btn xs" onClick={() => { setSel({ t0: ph.start, t1: ph.end }); setView({ t0: Math.max(0, ph.start - 0.3), t1: Math.min(dur, ph.end + 0.3) }); }}>Focus</button> {p.kind === 'reference' && <button className="btn xs" onClick={() => go({ page: 'training', profileId: p.id, section: { start: ph.start, end: ph.end } })}>Train</button>}</td></tr>; })}
        </tbody></table></div>
        <p className="small muted">Pauses: {a.pauses.filter(x => x.kind === 'short').length} short, {a.pauses.filter(x => x.kind === 'breath').length} breath-length, {a.pauses.filter(x => x.kind === 'section').length} between sections; {fmt(a.control.pauseMeanSec, 2)} s on average. Phrase lengths vary by about {fmt(a.control.phraseCv * 100)}% <span>(CV {fmt(a.control.phraseCv, 2)})</span>.</p>
      </section>

        <section className="card"><h2>Notes with quarter-tones <span className="badge explore">exploratory</span></h2>
          <p className="muted small">How much time the voice spends on each note name and on the quarter-tones between them, in any octave. It can help a knowledgeable listener talk about the scale used. The app never names the maqam by itself: that needs musical context and expertise a measurement cannot give.</p>
          <NoteColumns values={a.pitch.pitchClass24.map(v => v * 100)} labels={a.pitch.pitchClass24.map((_, i) => (i % 2 ? null : NOTE_NAMES[i / 2]))} titles={a.pitch.pitchClass24.map((_, i) => `${NOTE_NAMES[Math.floor(i / 2)]}${i % 2 ? ' + a quarter-tone' : ''}`)} ariaLabel="Share of time on each note name and quarter-tone" tone="ref" />
          <p className="small">Maqam label from a knowledgeable listener: <b>{p.maqamLabel || 'not set'}</b> <button className="btn xs ghost" onClick={() => setEditing(true)}>Edit</button></p>
        </section>
      
      <TechRecord a={a} />
      {editing && <EditProfile p={p} onClose={() => setEditing(false)} onSave={async np => { await db.put('profiles', np); await reload(); setEditing(false); }} categories={Array.from(new Set(profiles.map(x => x.category)))} />}
    </div>
  );
}


const dur = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;
/** Reciter voices first, then your takes (newest first), each with one line of detail. */
function voiceOptions(profiles: Profile[]): PickOption[] {
  const refs = profiles.filter(x => x.kind === 'reference'), takes = profiles.filter(x => x.kind === 'user').sort((a, b) => b.createdAt - a.createdAt);
  return [
    ...refs.map(x => ({ value: x.id, label: profileLabel(x), sub: `Reciter's voice · ${dur(x.analysis.source.durationSec)}`, group: 'Reciter voices', tone: 'ref' as const })),
    ...takes.map(x => ({ value: x.id, label: profileLabel(x), sub: `Your take · ${new Date(x.createdAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · ${dur(x.analysis.source.durationSec)}`, group: 'Your takes', tone: 'user' as const })),
  ];
}

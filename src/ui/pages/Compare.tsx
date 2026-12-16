import React, { useEffect, useMemo, useState } from 'react';
import { useApp, usePlayer, Empty, Stat, fmt, Progress, ChartToolbar, downloadBlob, safeName, profileLabel, Info } from '../components/common';
import { TimeChart, Waveform, Spectrogram, View, Tool } from '../viz/charts';
import { C, fmtTime, Band } from '../viz/draw';
import { db, Profile, Session, uid } from '../../store/db';
import { compareInWorker } from '../../audio/audio';
import { interpMap } from '../../dsp/compare';
import { median } from '../../dsp/stats';
import { sessionReportHTML } from '../../report/report';
import { toJSONSafe } from '../../dsp/serialize';

export function CompareStudio() {
  const { profiles, sessions, nav, go, settings, reload, toast } = useApp();
  const refs = profiles.filter(p => p.kind === 'reference'), mine = profiles.filter(p => p.kind === 'user');
  const [sessionId, setSessionId] = useState<string | undefined>(nav.sessionId);
  useEffect(() => { setSessionId(nav.sessionId); }, [nav.sessionId]);
  const [refId, setRefId] = useState(refs[0]?.id); const [userId, setUserId] = useState(nav.userId ?? mine[0]?.id);
  const [secChoice, setSecChoice] = useState('all'); const [job, setJob] = useState<{ stage: string; fraction: number; cancel: () => void } | null>(null);
  const session = sessions.find(s => s.id === sessionId);
  const ref = refs.find(r => r.id === refId);

  const run = async () => {
    const r = profiles.find(p => p.id === refId), u = profiles.find(p => p.id === userId); if (!r || !u) return;
    const section = secChoice === 'all' ? null : (() => { const ph = r.analysis.phrases[+secChoice]; return { start: Math.max(0, ph.start - 0.15), end: Math.min(r.analysis.source.durationSec, ph.end + 0.15) }; })();
    const j = compareInWorker(r.analysis, u.analysis, { refSection: section, deviationCents: settings.deviationCents }, (stage, fraction) => setJob({ stage, fraction, cancel: j.cancel }));
    setJob({ stage: 'Starting', fraction: 0, cancel: j.cancel });
    try {
      const { comparison, coach } = await j.promise;
      const s: Session = { id: uid(), createdAt: Date.now(), refId: r.id, userId: u.id, refName: r.name, refTitle: r.title, section: comparison.section, comparison, coach, source: 'studio' };
      await db.put('sessions', s); await reload(); setSessionId(s.id); go({ page: 'compare', sessionId: s.id });
    } catch (e: any) { if (e?.name !== 'AbortError') toast(`Comparison failed: ${e?.message || e}`, 'warn'); } finally { setJob(null); }
  };

  return (
    <div className="page">
      <header className="page-head"><div><h1>Comparison Studio</h1><p className="sub">Align a recording of yours with a reference and see where the two voices differ.</p></div>
        {session && <div className="actions"><button className="btn" onClick={() => { setSessionId(undefined); go({ page: 'compare' }); }}>New comparison</button></div>}</header>
      {!session && <section className="card setup">
        {refs.length === 0 || mine.length === 0 ? <Empty title="You need a reference and a recording of your own">{refs.length === 0 ? 'Import a reference in the Library. ' : ''}{mine.length === 0 ? 'Record a take in Live Training, or import your own file under “My recordings”.' : ''}</Empty> : <>
          <label>Reference<select value={refId} onChange={e => { setRefId(e.target.value); setSecChoice('all'); }}>{refs.map(r => <option key={r.id} value={r.id}>{profileLabel(r)}</option>)}</select></label>
          <label>Your recording<select value={userId} onChange={e => setUserId(e.target.value)}>{mine.map(r => <option key={r.id} value={r.id}>{r.title} · {new Date(r.createdAt).toLocaleString()}</option>)}</select></label>
          {ref && <label>Reference section<select value={secChoice} onChange={e => setSecChoice(e.target.value)}><option value="all">Whole recording</option>{ref.analysis.phrases.map((ph, i) => <option key={i} value={i}>Phrase {i + 1} ({fmtTime(ph.start)}–{fmtTime(ph.end)})</option>)}</select></label>}
          <button className="btn primary" onClick={run} disabled={!!job}>Compare</button>
          {job && <Progress {...job} onCancel={job.cancel} />}
          {sessions.length > 0 && <div className="recent"><h3>Recent sessions</h3>{sessions.slice(0, 6).map(s => <button key={s.id} className="list-item" onClick={() => setSessionId(s.id)}><span>{s.refName || s.refTitle}</span><span className="muted">{new Date(s.createdAt).toLocaleString()}</span><span>{fmt(s.comparison.relative.maeCents)}¢</span></button>)}</div>}
        </>}
      </section>}
      {session && <SessionView key={session.id} session={session} />}
    </div>
  );
}

export function SessionView({ session }: { session: Session }) {
  const { profiles, settings, go } = useApp();
  const ref = profiles.find(p => p.id === session.refId), user = profiles.find(p => p.id === session.userId);
  if (!ref || !user) return <Empty title="This session's recordings were deleted" />;
  return <SessionInner session={session} ref_={ref} user={user} mode0={settings.compareMode} go={go} />;
}

function SessionInner({ session, ref_: ref, user, mode0, go }: { session: Session; ref_: Profile; user: Profile; mode0: 'relative' | 'absolute'; go: any }) {
  const cmp = session.comparison; const A = ref.analysis, U = user.analysis; const sec = cmp.section!, usec = cmp.userSection!;
  const [mode, setMode] = useState(mode0); const [aligned, setAligned] = useState(true);
  const [view, setView] = useState<View>({ t0: sec.start, t1: sec.end }); const [tool, setTool] = useState<Tool>('pan'); const [sel, setSel] = useState<View | null>(null);
  const [rb, setRb] = useState<Blob | null>(null), [ub, setUb] = useState<Blob | null>(null);
  useEffect(() => { if (ref.audioId) db.getBlob(ref.audioId).then(setRb); if (user.audioId) db.getBlob(user.audioId).then(setUb); }, [ref.audioId, user.audioId]);
  const rp = usePlayer(rb), up = usePlayer(ub);
  const toUser = (t: number) => interpMap(cmp.path.ref, cmp.path.user, t), toRef = (t: number) => interpMap(cmp.path.user, cmp.path.ref, t);
  const refMed = median(Array.from(A.frames.f0.slice(Math.floor(sec.start / A.frames.hopSec), Math.ceil(sec.end / A.frames.hopSec))).filter(Number.isFinite));
  const userMed = median(Array.from(U.frames.f0.slice(Math.floor(usec.start / U.frames.hopSec), Math.ceil(usec.end / U.frames.hopSec))).filter(Number.isFinite));

  const series = useMemo(() => {
    const rh = A.frames.hopSec, uh = U.frames.hopSec;
    const rs = Math.floor(sec.start / rh), re = Math.ceil(sec.end / rh); const rv = A.frames.f0.slice(rs, re);
    const us = Math.floor(usec.start / uh), ue = Math.ceil(usec.end / uh); const uv = U.frames.f0.slice(us, ue);
    const tr = (v: Float32Array, med: number) => (mode === 'relative' ? v.map(x => 12 * Math.log2(x / med)) : v);
    const times = new Float32Array(uv.length); for (let i = 0; i < uv.length; i++) { const t = (us + i) * uh; times[i] = aligned ? toRef(t) : sec.start + (t - usec.start); }
    return [{ values: tr(rv, refMed), t0: rs * rh, hop: rh, color: C.ref, label: 'Reference', width: 2 }, { values: tr(uv, userMed), times, hop: uh, color: C.user, label: 'You', width: 2 }];
  }, [mode, aligned, cmp]); // eslint-disable-line react-hooks/exhaustive-deps
  const bands: Band[] = aligned ? cmp.deviations.map(d => ({ t0: d.refStart, t1: d.refEnd, color: d.direction === 'higher' ? C.devHi : C.devLo })) : [];
  const yRange: [number, number] = mode === 'relative' ? [-10, 10] : [Math.max(40, Math.min(A.pitch.p2, U.pitch.p2) / 1.3), Math.min(1500, Math.max(A.pitch.p98, U.pitch.p98) * 1.3)];
  const uView = aligned ? { t0: toUser(view.t0), t1: Math.max(toUser(view.t1), toUser(view.t0) + 0.3) } : { t0: usec.start + (view.t0 - sec.start), t1: usec.start + (view.t1 - sec.start) };
  const uSel = sel ? { t0: toUser(sel.t0), t1: toUser(sel.t1) } : null;
  const refHeads = [{ t: rp.time, color: C.head }, ...(up.playing ? [{ t: toRef(up.time), color: C.user }] : [])];
  const userHeads = [{ t: up.time, color: C.head }, ...(rp.playing ? [{ t: toUser(rp.time), color: C.ref }] : [])];
  const tp = { view, onView: setView, duration: A.source.durationSec, tool, selection: sel, onSelect: setSel, onSeek: (t: number) => { rp.seek(t); up.seek(toUser(t)); } };
  const tpU = { view: uView, onView: (v: View) => setView(aligned ? { t0: toRef(v.t0), t1: toRef(v.t1) } : { t0: sec.start + v.t0 - usec.start, t1: sec.start + v.t1 - usec.start }), duration: U.source.durationSec, tool, selection: uSel, onSelect: (s: View | null) => setSel(s && { t0: toRef(s.t0), t1: toRef(s.t1) }), onSeek: (t: number) => { up.seek(t); rp.seek(toRef(t)); } };
  const focus = (a: number, b: number) => { setSel({ t0: a, t1: b }); setView({ t0: Math.max(0, a - 0.5), t1: Math.min(A.source.durationSec, b + 0.5) }); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const abPlay = (a: number, b: number) => { up.pause(); rp.play(a, b); const dur = ((b - a) / rp.rate) * 1000 + 400; setTimeout(() => { rp.pause(); up.play(toUser(a), toUser(b)); }, dur); };
  const rel = cmp.relative;

  return <>
    <div className="session-head card">
      <div><div className="muted small">{session.source === 'live' ? 'Live training session' : 'Studio comparison'} · {new Date(session.createdAt).toLocaleString()}</div>
        <h2>{profileLabel(ref)} <span className="muted">vs</span> your take</h2>
        <div className="muted small">Reference section {fmtTime(sec.start)}–{fmtTime(sec.end)} · your take {fmtTime(usec.start)}–{fmtTime(usec.end)}</div></div>
      <div className="actions">
        <button className="btn" onClick={() => downloadBlob(new Blob([sessionReportHTML(session, ref, user)], { type: 'text/html' }), `${safeName(`Session report ${ref.name || ref.title} ${new Date(session.createdAt).toISOString().slice(0, 10)}`)}.html`)}>Export report</button>
        <button className="btn ghost" onClick={() => downloadBlob(new Blob([JSON.stringify({ format: 'qiraat-voice-lab/session', session: toJSONSafe(session) })], { type: 'application/json' }), `${safeName(`Session ${new Date(session.createdAt).toISOString().slice(0, 10)}`)}.json`)}>JSON</button>
        <button className="btn primary" onClick={() => go({ page: 'training', profileId: ref.id, section: sel ? { start: sel.t0, end: sel.t1 } : sec })}>Practise {sel ? 'selection' : 'again'}</button>
      </div>
    </div>

    <section className="grid stats">
      <Stat label="Melody shape match" value={fmt(rel.correlation, 2)} hint="How alike the rise and fall of the two melodies are, from 0 (unrelated) to 1 (the same shape). Each voice is measured from its own natural pitch, so a higher or lower voice does not count against you. It describes similarity to this reciter only, not correctness. (Technical name: contour correlation.)" />
      <Stat label="Average melody difference" value={fmt(rel.maeCents)} unit="¢" hint="On average, how far the shape of your melody was from the reciter's (100¢ is one note step). Lower is closer. Each voice is measured from its own natural pitch." tone={rel.maeCents > 150 ? 'warn' : undefined} />
      <Stat label="Same direction" value={fmt(rel.directionAgreementPct)} unit="%" hint="How often your voice moved the same way as the reciter's at the same moment: up, down or level." />
      <Stat label="Voice height difference" value={`${cmp.registerOffsetSemis > 0 ? '+' : ''}${fmt(cmp.registerOffsetSemis, 1)}`} unit=" steps" hint="How much higher (+) or lower (−) your voice naturally sits than the reciter's, in note steps. This is your voice type, not a mistake." />
      <Stat label="Actual pitch difference" value={fmt(cmp.absolute.maeCents)} unit="¢" hint="How far your actual pitch was from the reciter's, without allowing for voice type. It mostly reflects how high or low your voice naturally is." />
      <Stat label="Moments compared" value={`${rel.pairs}`} hint="How many moments (each a fiftieth of a second) had a clear pitch in both voices. Under about 100, treat every number here as rough." tone={rel.pairs < 100 ? 'warn' : undefined} />
    </section>

    <section className="card viz">
      <ChartToolbar tool={tool} setTool={setTool} view={view} setView={setView} duration={A.source.durationSec} selection={sel} setSelection={setSel}
        extra={<>
          <div className="seg" role="group" aria-label="Pitch scale"><button className={mode === 'relative' ? 'on' : ''} onClick={() => setMode('relative')}>Relative</button><button className={mode === 'absolute' ? 'on' : ''} onClick={() => setMode('absolute')}>Absolute Hz</button></div>
          <div className="seg" role="group" aria-label="Time alignment"><button className={aligned ? 'on' : ''} onClick={() => setAligned(true)}>DTW aligned</button><button className={!aligned ? 'on' : ''} onClick={() => setAligned(false)}>Raw time</button></div>
          <div className="seg">
            <button onClick={() => (rp.playing ? rp.pause() : sel ? rp.play(sel.t0, sel.t1) : rp.play(view.t0, view.t1))} disabled={!rb}>{rp.playing ? '❚❚' : '▶'} Reference</button>
            <button onClick={() => (up.playing ? up.pause() : up.play(uSel ? uSel.t0 : uView.t0, uSel ? uSel.t1 : uView.t1))} disabled={!ub}>{up.playing ? '❚❚' : '▶'} You</button>
            <button onClick={() => abPlay(sel ? sel.t0 : view.t0, sel ? sel.t1 : view.t1)} disabled={!rb || !ub} title="Play the reference, then your aligned section">A/B</button>
            <button className={rp.loop ? 'on' : ''} onClick={() => { rp.setLoop(!rp.loop); up.setLoop(!rp.loop); }}>⟲</button>
            <select value={rp.rate} onChange={e => { rp.setRate(+e.target.value); up.setRate(+e.target.value); }} aria-label="Speed">{[0.5, 0.75, 1].map(r => <option key={r} value={r}>{r}×</option>)}</select>
          </div></>} />
      <div className="viz-label">Pitch overlay on the reference timeline {aligned ? '(your take warped by DTW)' : '(both from section start, no warping)'} <span className="legend"><i style={{ background: C.ref }} /> reference <i style={{ background: C.user }} /> you <i style={{ background: C.devHi }} /> you higher <i style={{ background: C.devLo }} /> you lower</span></div>
      <TimeChart {...tp} ariaLabel="Pitch comparison overlay" height={300} spec={{ yMode: mode === 'relative' ? 'linear' : 'logHz', yRange, noteAxis: mode === 'absolute', a4: A.config.a4Hz, yLabel: mode === 'relative' ? 'semitones from own median' : 'F0 (Hz)', yUnit: mode === 'relative' ? ' st' : ' Hz', series, bands, playheads: refHeads, hLines: mode === 'relative' ? [{ y: 0, color: C.axis }] : [] }} />
      <div className="viz-label">Waveforms (linked through the alignment)</div>
      <Waveform {...tp} peaks={A.peaks} color={C.ref} label="Reference" playheads={refHeads} bands={bands} />
      <Waveform {...tpU} peaks={U.peaks} color={C.user} label="You" playheads={userHeads} />
      <div className="viz-label">Spectrograms</div>
      {A.spectrogram && <Spectrogram {...tp} spec={A.spectrogram} maxHz={4000} label="Reference" playheads={refHeads} height={150} />}
      {U.spectrogram && <Spectrogram {...tpU} spec={U.spectrogram} maxHz={4000} label="You" playheads={userHeads} height={150} />}
    </section>

    <section className="card"><h2>Improvement coach</h2>
      <p className="muted small">Each item says what was measured, where, why it matters, and a practical exercise with a measurable target. Never force high notes or practise through strain.</p>
      <div className="recs">{session.coach.recommendations.map(r => <article key={r.id} className={`rec ${r.severity}`} data-testid="recommendation">
        <div className="rec-head"><span className="rec-cat">{r.category}</span><span className={`badge sev-${r.severity}`}>{r.severity === 'info' ? 'note' : r.severity}</span>{r.at && <button className="btn xs" onClick={() => focus(r.at!.refStart, r.at!.refEnd)}>Show</button>}</div>
        <dl><dt>Detected</dt><dd>{r.detected}</dd><dt>Where</dt><dd>{r.where}</dd><dt>Why it matters</dt><dd>{r.why}</dd><dt>How to improve</dt><dd>{r.how}</dd><dt>Exercise</dt><dd>{r.exercise}</dd><dt>Target</dt><dd className="target">{r.target}</dd></dl>
      </article>)}</div>
      {session.coach.strengths.length > 0 && <><h3>What is going well</h3><ul className="strengths">{session.coach.strengths.map((s, i) => <li key={i}><b>{s.category}:</b> {s.text}</li>)}</ul></>}
    </section>

    <section className="card"><h2>Phrase by phrase</h2>
      <div className="table-wrap"><table><thead><tr><th>#</th><th>Reference</th><th>You</th><th>Duration ratio</th><th>Contour diff.</th><th>r</th><th>Range ref / you</th><th></th></tr></thead><tbody>
        {cmp.phrases.map(p => <tr key={p.index} className={cmp.strongest.includes(p.index) ? 'good-row' : cmp.weakest.includes(p.index) ? 'warn-row' : ''}>
          <td>{p.index + 1}{cmp.strongest.includes(p.index) ? ' ★' : cmp.weakest.includes(p.index) ? ' ⚑' : ''}</td><td>{fmtTime(p.refStart)}–{fmtTime(p.refEnd)}</td><td>{fmtTime(p.userStart)}–{fmtTime(p.userEnd)}</td>
          <td className={Math.abs(p.durationRatio - 1) > 0.25 ? 'warn-text' : ''}>{fmt(p.durationRatio, 2)}×</td><td>{p.voicedPairs >= 15 ? `${fmt(p.relMaeCents)}¢` : 'too little voice'}</td><td>{fmt(p.correlation, 2)}</td><td>{fmt(p.refRangeSemis, 1)} / {fmt(p.userRangeSemis, 1)} st</td>
          <td className="nowrap"><button className="btn xs" onClick={() => abPlay(p.refStart, p.refEnd)} disabled={!rb || !ub}>A/B</button> <button className="btn xs" onClick={() => focus(p.refStart, p.refEnd)}>Show</button> <button className="btn xs" onClick={() => go({ page: 'training', profileId: ref.id, section: { start: p.refStart, end: p.refEnd } })}>Practise</button></td></tr>)}
      </tbody></table></div>
      <p className="small">★ strongest matching · ⚑ largest deviation. Spread of contour difference across phrases: {fmt(cmp.phraseConsistencyCents)}¢ (lower = more consistent).</p>
      {cmp.deviations.length > 0 && <><h3>Deviation regions</h3><ul className="devs">{cmp.deviations.map((d, i) => <li key={i}><button className="link" onClick={() => focus(d.refStart, d.refEnd)}>{fmtTime(d.refStart)}–{fmtTime(d.refEnd)}</button>: you were {d.direction} by about {fmt(Math.abs(d.meanCents))}¢ relative to the reference contour (your take {fmtTime(d.userStart)}–{fmtTime(d.userEnd)})</li>)}</ul></>}
    </section>

    <section className="card"><h2>Measurements: reference vs you</h2>
      <div className="table-wrap"><table><thead><tr><th>Characteristic</th><th>Reference</th><th>You</th><th>Difference</th><th>How it is measured</th></tr></thead><tbody>
        {cmp.metrics.map(m => <tr key={m.key}><td>{m.label}</td><td>{m.ref == null ? '—' : `${fmt(m.ref, m.unit === 'r' || m.unit === 'CV' ? 2 : 1)} ${m.unit}`}</td><td>{m.user == null ? '—' : `${fmt(m.user, m.unit === 'r' || m.unit === 'CV' ? 2 : 1)} ${m.unit}`}</td><td>{m.diff == null ? '—' : `${m.diff > 0 ? '+' : ''}${fmt(m.diff, 1)}`}</td><td className="small muted">{m.method}</td></tr>)}
      </tbody></table></div>
    </section>

    <section className="card"><details><summary><h2 style={{ display: 'inline' }}>Methodology & limitations</h2></summary>
      <h3>Method</h3><ul>{cmp.methodology.map((m, i) => <li key={i}>{m}</li>)}</ul>
      <h3>Limitations</h3><ul>{cmp.limitations.map((m, i) => <li key={i}>{m}</li>)}</ul>
      <p className="small">No single “similarity %” is shown on purpose: a number like that would suggest precision the measurements do not have.</p>
    </details></section>
  </>;
}

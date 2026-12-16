import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { VoiceRibbon, UserLayer, Span, MARK_COLOR, ribbonLayout } from './VoiceRibbon';
import { buildRefTrack, buildUserReviewTrack, PitchMode, noteOffset, onPitch } from '../../dsp/track';
import { reviewTake, Insight, clock, KIND_LABEL } from '../../dsp/insights';
import { assessPhrases, CompareMode } from '../../dsp/assess';
import { describeHz } from '../../dsp/notes';
import { buildRefTrack as buildAlignTrack } from '../../dsp/live';
import { interpMap } from '../../dsp/compare';
import { LiveSession, MicPermissionError, encodeWav, decodeToMono, analyzeInWorker, compareInWorker } from '../../audio/audio';
import { db, newProfile, uid, Profile, Session, Settings } from '../../store/db';
import { usePlayer } from '../components/common';
import { configFromSettings } from '../pages/Library';
import { TakesSheet } from './Sheets';
import { LayersMenu } from './LayersMenu';
import { ChartLayers, loadLayers, saveLayers, GUIDED, DETAILED, levelOf } from './layers';
import { PhrasePanel, phraseOf } from './PhrasePanel';
import { useAttempts } from './attempts';
import { MicCheck } from './MicCheck';
import { MicIssue, MicMonitor } from '../../audio/quality';
import { Brand, PlayIcon, PauseIcon, ChevronIcon, RestartIcon, GearIcon, ChartIcon, BulbIcon, LeafIcon } from './icons';

type Phase = 'ready' | 'starting' | 'recording' | 'processing' | 'review';
type Mode = 'along' | 'alone';
const LS = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const LSset = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };
const OUTPUT_LATENCY = 0.1;
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5];

interface Live { times: number[]; hz: number[]; energy: number[]; voiced: number[]; userMed: number; t: number; startPerf: number; mapStart: number | null; pos: number | null; }
interface Review { session: Session; user: Profile; }

export function Studio({ refProfile: ref, settings, sessions, reload, onVoices, onStartOver, onDetails, intro, onIntroDone, onRename, onDeleteTake }: {
  refProfile: Profile; settings: Settings; sessions: Session[]; reload: () => Promise<void>;
  onVoices: () => void; onStartOver: () => void; onDetails: (tab: 'voice' | 'comparison' | 'sessions' | 'settings', sessionId?: string) => void;
  intro: boolean; onIntroDone: () => void; onRename: (p: Partial<Profile>) => void; onDeleteTake: (s: Session) => Promise<boolean>;
}) {
  const A = ref.analysis; const dur = A.source.durationSec;
  const track = useMemo(() => buildRefTrack(A), [A]);
  // a one-line summary of the recitation above the chart
  const facts = useMemo(() => {
    const fin: number[] = []; for (const v of track.semis) if (Number.isFinite(v)) fin.push(v); if (fin.length < 20) return null; fin.sort((a, b) => a - b);
    const q = (p: number) => fin[Math.floor(p * (fin.length - 1))]; const lo = q(0.02), hi = q(0.98); const hz = (v: number) => Math.round(track.medianHz * 2 ** (v / 12));
    const holds = track.holds.filter(h => h.end - h.start >= 0.45); const home = track.levels.find(l => l.home);
    let hiN = 0, loN = 0; for (const v of fin) { if (v > track.registers.high) hiN++; else if (v < track.registers.low) loN++; }
    const reg = { high: hiN / fin.length, low: loN / fin.length, middle: 1 - (hiN + loN) / fin.length };
    return { lo: hz(lo), hi: hz(hi), span: hi - lo, home: home ? { hz: Math.round(home.hz), note: describeHz(home.hz, settings.a4Hz).label } : null, reg, notes: track.notes.length,
      phrases: A.phrases.length, holds: holds.length, longest: holds.reduce((m, h) => Math.max(m, h.end - h.start), 0) };
  }, [track, A, settings.a4Hz]);
  const [refBlob, setRefBlob] = useState<Blob | null>(null); const [userBlob, setUserBlob] = useState<Blob | null>(null);
  useEffect(() => { setRefBlob(null); if (ref.audioId) db.getBlob(ref.audioId).then(setRefBlob); }, [ref.audioId]);
  const rp = usePlayer(refBlob), up = usePlayer(userBlob);

  const [phase, setPhase] = useState<Phase>('ready'); const [mode, setModeS] = useState<Mode>(LS('qvl.mode', 'along') as Mode);
  const [phones, setPhonesS] = useState(LS('qvl.phones', '1') === '1'); const [selection, setSelection] = useState<Span | null>(null);
  const [err, setErr] = useState<string | null>(null); const [proc, setProc] = useState<{ text: string; f: number } | null>(null);
  const [review, setReview] = useState<Review | null>(null); const [pitchMode, setPitchMode] = useState<PitchMode>('shape');
  const [active, setActive] = useState<{ id: string; x: number } | null>(null); const [inStep, setInStep] = useState(false); const [elapsed, setElapsed] = useState(0);
  const [mic, setMic] = useState<'unknown' | 'granted' | 'prompt' | 'denied' | 'none'>('unknown'); const [howto, setHowto] = useState(false); const [layers, setLayersState] = useState<ChartLayers>(loadLayers); const setLayers = (l: ChartLayers) => { setLayersState(l); saveLayers(l); }; const [takesOpen, setTakesOpen] = useState(false);
  const setMode = (m: Mode) => { setModeS(m); LSset('qvl.mode', m); }; const setPhones = (b: boolean) => { setPhonesS(b); LSset('qvl.phones', b ? '1' : '0'); };
  const session = useRef<LiveSession | null>(null); const live = useRef<Live | null>(null); const practice = useRef<Span>({ t0: 0, t1: dur });
  const stageRef = useRef<HTMLDivElement>(null);
  const [micIssues, setMicIssues] = useState<MicIssue[]>([]); const monitor = useRef<MicMonitor | null>(null);

  useEffect(() => { // reset everything when the reference changes
    setPhase('ready'); setReview(null); setSelection(null); setActive(null); setUserBlob(null); live.current = null;
  }, [ref.id]);
  useEffect(() => {
    if (!navigator.mediaDevices?.getUserMedia) { setMic('none'); return; }
    (navigator as any).permissions?.query({ name: 'microphone' }).then((s: any) => { setMic(s.state); s.onchange = () => setMic(s.state); }).catch(() => setMic('unknown'));
  }, []);
  useEffect(() => () => { void session.current?.stop(); }, []);

  // ------------------------------------------------------------------ data for the ribbon
  const reviewTrack = useMemo(() => (review ? buildUserReviewTrack(review.user.analysis, review.session.comparison, track.medianHz, pitchMode) : null), [review, pitchMode, track]);
  const liveCache = useRef<{ n: number; med: number; layer: UserLayer } | null>(null);
  const getUser = useCallback((): UserLayer | null => {
    if (phase === 'review' && reviewTrack) return reviewTrack;
    const L = live.current; if (!L || !L.times.length) return null;
    const base = pitchMode === 'exact' ? track.medianHz : L.userMed; if (!Number.isFinite(base)) return null;
    const c = liveCache.current; if (c && c.n === L.times.length && c.med === base) return c.layer;
    const semis = new Float32Array(L.hz.length); for (let i = 0; i < L.hz.length; i++) semis[i] = Number.isFinite(L.hz[i]) ? 12 * Math.log2(L.hz[i] / base) : NaN;
    const layer: UserLayer = { times: L.times, semis: smoothLive(semis), energy: L.energy, baseHz: base, relative: pitchMode !== 'exact' }; liveCache.current = { n: L.times.length, med: base, layer }; return layer;
  }, [phase, reviewTrack, pitchMode, track]);
  // the review of a take, in the comparison the learner chose (melody shape or actual pitch), with alignment confidence
  const cmode: CompareMode = pitchMode === 'exact' ? 'absolute' : 'relative';
  const assessments = useMemo(() => (review ? assessPhrases(A, review.user.analysis, review.session.comparison) : null), [review, A]);
  const R = useMemo(() => (review && assessments ? reviewTake(A, review.user.analysis, review.session.comparison, { mode: cmode, deviationCents: settings.deviationCents, assessments, excluded: review.session.excluded }) : null),
    [review, assessments, cmode, settings.deviationCents, A]);
  const attempts = useAttempts(A, sessions);
  const heads = useRef({ ref: null as number | null, user: null as number | null }); const cmp = review?.session.comparison;
  heads.current = phase === 'recording' && mode === 'alone' ? { ref: live.current?.pos ?? null, user: null }
    : { ref: up.playing ? null : rp.time > 0 || rp.playing ? rp.time : null, user: up.playing && cmp ? interpMap(cmp.path.user, cmp.path.ref, up.time) : null };
  const getPlayheads = useCallback(() => heads.current, []);
  const getFollow = useCallback(() => (phase === 'recording' || rp.playing || up.playing ? heads.current.ref ?? heads.current.user : null), [phase, rp.playing, up.playing]);

  // ------------------------------------------------------------------ recording
  const start = async () => {
    setErr(null); setActive(null); rp.pause(); up.pause();
    const sec = selection ? { t0: selection.t0, t1: selection.t1 } : { t0: 0, t1: dur }; practice.current = sec;
    const L: Live = { times: [], hz: [], energy: [], voiced: [], userMed: NaN, t: 0, startPerf: 0, mapStart: null, pos: null }; live.current = L; liveCache.current = null;
    setReview(null); setUserBlob(null); setPhase('starting');
    const mon = new MicMonitor(); monitor.current = mon; setMicIssues([]);
    const s = new LiveSession(u => {
      mon.push(u.frames, u.peak, u.noiseFloorDb);
      const rate = rp.rate;
      if (mode === 'along') {
        for (const f of u.frames) {
          L.t = f.t; if (L.mapStart == null) continue;
          const rt = sec.t0 + (f.t - L.mapStart) * rate; if (rt < sec.t0 - 0.2 || rt > sec.t1 + 0.6) continue;
          L.times.push(rt); L.hz.push(f.hz); L.energy.push(dbNorm(f.rmsDb));
          if (Number.isFinite(f.hz)) pushVoiced(L, f.hz);
        }
      } else {
        const lastDb = u.frames.length ? u.frames[u.frames.length - 1].rmsDb : -60; if (u.frames.length) L.t = u.frames[u.frames.length - 1].t;
        for (const p of u.points) { L.times.push(p.refT); L.hz.push(p.userHz); L.energy.push(dbNorm(lastDb)); if (Number.isFinite(p.userHz)) pushVoiced(L, p.userHz); }
        if (u.position != null) L.pos = u.position;
      }
      updateInStep(L);
    }, e => { mon.event(e); setMicIssues(mon.issues()); });
    try {
      await s.start(mode === 'alone' ? buildAlignTrack(A, sec.t0, sec.t1) : null, { thresholdCents: settings.deviationCents, fmin: settings.fminHz, fmax: settings.fmaxHz, echoCancellation: mode === 'along' && !phones });
      session.current = s; L.startPerf = s.startedAt; setPhase('recording'); setMic('granted');
      if (mode === 'along') {
        const playPerf = await rp.play(sec.t0, sec.t1);
        // map capture time → reference time: playback began (playPerf − capture start) after capture; the singer hears it ~output latency later
        L.mapStart = ((playPerf ?? performance.now()) - s.startedAt) / 1000 + OUTPUT_LATENCY;
      }
    } catch (e: any) {
      setPhase('ready'); live.current = null;
      if (e instanceof MicPermissionError) { setErr(e.message); if (/denied/i.test(e.message)) setMic('denied'); } else setErr(`Could not start recording: ${e?.message || e}`);
    }
  };
  const lastStepAt = useRef(0); const stepTimer = useRef(0);
  const updateInStep = (L: Live) => {
    const now = performance.now(); if (now - stepTimer.current < 250) return; stepTimer.current = now;
    const mi = monitor.current?.issues() ?? []; setMicIssues(prev => (prev.map(x => x.kind).join() === mi.map(x => x.kind).join() ? prev : mi));
    if (!Number.isFinite(L.userMed)) return; let ok = 0, tot = 0; const n = L.times.length;
    for (let i = n - 1; i >= 0 && tot < 120; i--) {
      if (L.times[n - 1] - L.times[i] > 1.5) break; const hz = L.hz[i]; if (!Number.isFinite(hz)) continue;
      const ri = Math.round(L.times[i] / track.hop); const rs = track.semis[ri]; if (!Number.isFinite(rs)) continue;
      tot++; if (Math.abs(12 * Math.log2(hz / L.userMed) - rs) < 0.6) ok++;
    }
    if (tot >= 40 && ok / tot >= 0.75) lastStepAt.current = now;
    setInStep(now - lastStepAt.current < 1200); setElapsed(L.t);
  };
  // stop automatically when the reference finishes in recite-along mode
  const wasPlaying = useRef(false);
  useEffect(() => { if (phase === 'recording' && mode === 'along' && wasPlaying.current && !rp.playing) { const t = setTimeout(() => void stop(true), 1200); return () => clearTimeout(t); } wasPlaying.current = rp.playing; }, [rp.playing, phase]); // eslint-disable-line react-hooks/exhaustive-deps

  const stop = async (keep: boolean) => {
    const s = session.current; if (!s) return; session.current = null;
    // how far into the reference the learner got: the playback position when reciting along, the live alignment otherwise
    const reached = mode === 'along' ? rp.time : live.current?.pos ?? null; rp.pause(); setInStep(false); setMicIssues([]); monitor.current = null;
    setPhase('processing'); setProc({ text: 'Listening to your recitation…', f: 0.05 });
    const { samples, sampleRate } = await s.stop();
    if (!keep || samples.length < sampleRate * 1) { setProc(null); setPhase('ready'); live.current = null; if (keep) setErr('That take was too short to analyse. Try reciting for a few seconds.'); return; }
    try {
      const cfg = configFromSettings(settings); const wav = encodeWav(samples, sampleRate); const d = await decodeToMono(await wav.arrayBuffer(), cfg.sampleRate);
      const when = new Date();
      const analysis = await analyzeInWorker(d.samples, { fileName: `Practice ${when.toLocaleString()}.wav`, mimeType: 'audio/wav', sizeBytes: wav.size, durationSec: d.duration, channels: 1, analysisSampleRate: cfg.sampleRate, isVideo: false }, cfg,
        (_s, f) => setProc({ text: 'Listening to your recitation…', f: 0.05 + f * 0.55 })).promise;
      const audioId = `audio-${uid()}`; await db.putBlob(audioId, wav);
      const user = newProfile(analysis, 'user', { audioId, audioMime: 'audio/wav', name: 'Me', title: `Practice · ${ref.title}`, category: 'My recordings' }); await db.put('profiles', user);
      setProc({ text: 'Aligning your voice with the reciter…', f: 0.65 });
      const sec = practice.current;
      // a take that stopped well before the end of the passage is compared only up to where the learner got (plus a margin for alignment)
      const early = reached != null && Number.isFinite(reached) && reached < sec.t1 - 1.5 ? Math.min(sec.t1, Math.max(sec.t0 + 2, reached + 1)) : null;
      const { comparison, coach } = await compareInWorker(A, analysis, { refSection: { start: sec.t0, end: early ?? sec.t1 }, deviationCents: settings.deviationCents }).promise;
      setProc({ text: 'Preparing your feedback…', f: 0.92 });
      const sess: Session = { id: uid(), createdAt: Date.now(), refId: ref.id, userId: user.id, refName: ref.name, refTitle: ref.title, section: comparison.section, comparison, coach, source: 'live', ...(early != null ? { stoppedEarly: { at: early, end: sec.t1 } } : {}) };
      await db.put('sessions', sess); await reload();
      setUserBlob(wav); setReview({ session: sess, user });
      setProc(null); setPhase('review'); live.current = null;
    } catch (e: any) { setProc(null); setPhase('ready'); setErr(`Your take could not be processed (${e?.message || e}).`); }
  };
  // reopen a saved take: its analysis on the chart, its recording ready to hear
  const openTake = async (s: Session, keepSelection = false) => {
    setTakesOpen(false); rp.pause(); up.pause();
    const user = await db.get<Profile>('profiles', s.userId).catch(() => undefined);
    if (!user) { setErr('This take’s analysis is missing, so it cannot be reopened.'); return; }
    const blob = user.audioId ? await db.getBlob(user.audioId) : null;
    setErr(blob ? null : 'This take’s recording is missing: its analysis is shown, but it cannot be played.'); live.current = null; if (!keepSelection) setSelection(null); setActive(null);
    setUserBlob(blob); setReview({ session: s, user }); setPhase('review');
    if (!keepSelection) window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const deleteTake = async (s: Session) => { const open = review?.session.id === s.id; if (await onDeleteTake(s) && open) reset(); };
  const reset = () => { rp.pause(); up.pause(); setReview(null); setUserBlob(null); setSelection(null); setActive(null); live.current = null; setPhase('ready'); setErr(null); };

  // ------------------------------------------------------------------ playback helpers
  const toUser = (t: number) => (cmp ? interpMap(cmp.path.ref, cmp.path.user, t) : t);
  const playRef = (s?: Span | null, rate?: number) => { up.pause(); if (rate) rp.setRate(rate); return s ? rp.play(Math.max(0, s.t0 - 0.15), s.t1 + 0.15) : rp.play(); };
  const playMine = (s?: Span | null) => { rp.pause(); if (up.playing && !s) { up.pause(); return Promise.resolve(null); } const sp = s ?? (cmp?.section ? { t0: cmp.section.start, t1: cmp.section.end } : null); if (!sp) return up.play(); return up.play(Math.max(0, toUser(sp.t0) - 0.15), toUser(sp.t1) + 0.15); };
  const both = async (s?: Span | null) => { const sp = s ?? (cmp?.section ? { t0: cmp.section.start, t1: cmp.section.end } : { t0: 0, t1: dur }); rp.setLoop(false); up.setLoop(false); await playRef(sp); const ms = ((sp.t1 - sp.t0 + 0.3) / rp.rate) * 1000 + 350; window.setTimeout(() => { rp.pause(); void playMine(sp); }, ms); };
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.code === 'Space' && !(e.target as HTMLElement).closest('input,textarea,select,button')) { e.preventDefault(); if (phase === 'recording') return; rp.playing ? rp.pause() : playRef(selection); } }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); });

  const activeIns = R?.insights.find(i => i.id === active?.id) ?? null;
  const summary = R?.summary ?? null;
  const noteScore = useMemo(() => { // notes sung within half a semitone of the reciter's (in the chosen pitch view)
    if (!reviewTrack) return null; let ok = 0, n = 0;
    for (const nb of track.notes) { const o = noteOffset(nb, reviewTrack.times, reviewTrack.semis); if (o == null) continue; n++; if (onPitch(o)) ok++; }
    return n ? { ok, n } : null;
  }, [reviewTrack, track]);
  const verdicts = R?.verdicts ?? null;
  const practise = (i: Insight) => { const s = { t0: Math.max(0, i.t0 - 0.6), t1: Math.min(dur, i.t1 + 0.6) }; const ph = A.phrases.find(p => p.start <= i.t0 + 0.05 && p.end >= i.t1 - 0.05); rp.pause(); up.pause(); setActive(null); setSelection(ph ? { t0: ph.start, t1: ph.end } : s); window.scrollTo({ top: 0, behavior: 'smooth' }); }; // the review stays open; the phrase panel records just this part
  const tip = R ? [...R.insights].filter(i => i.kind !== 'match' && i.kind !== 'noisy').sort((a, b) => b.weight - a.weight)[0] ?? null : null;
  const openInsight = (i: Insight) => { setSelection({ t0: i.t0, t1: i.t1 }); const st = stageRef.current; const w = (st?.clientWidth ?? 800) - 20; const RL = ribbonLayout(w, 400, layers); const v = dur > 40 ? null : (((i.t0 + i.t1) / 2) / dur) * (RL.plotR - RL.PL) + RL.PL + 10; setActive({ id: i.id, x: v ?? w / 2 }); window.scrollTo({ top: 0, behavior: 'smooth' }); };

  const recording = phase === 'recording' || phase === 'starting'; const userShown = recording || phase === 'review';
  const level = levelOf(layers);

  // ------------------------------------------------------------------ phrases and bookmarks
  const selectSpan = (sp: Span, loop = false) => { setSelection(sp); setActive(null); rp.setLoop(loop); up.setLoop(false); if (loop) void playRef(sp); else rp.seek(sp.t0); };
  const marks = ref.bookmarks ?? [];
  const covers = (m: Span, s: Span) => { const o = Math.min(m.t1, s.t1) - Math.max(m.t0, s.t0); return o >= 0.8 * (m.t1 - m.t0) && o >= 0.8 * (s.t1 - s.t0); };
  const markIdx = selection ? marks.findIndex(m => covers(m, selection)) : -1;
  const toggleBookmark = () => { if (!selection) return; onRename({ bookmarks: markIdx >= 0 ? marks.filter((_, k) => k !== markIdx) : [...marks, { t0: selection.t0, t1: selection.t1 }].sort((a, b) => a.t0 - b.t0) }); };
  const selPhrase = phraseOf(A.phrases, selection);
  const selVerdict = selection && verdicts ? (selPhrase >= 0 ? verdicts.find(v => v.index === selPhrase) ?? null : null) : null;
  const toggleExclude = async (idx: number) => {
    if (!review) return; const ex = new Set<number>(review.session.excluded ?? []); if (ex.has(idx)) ex.delete(idx); else ex.add(idx);
    const ns: Session = { ...review.session, excluded: [...ex].sort((a, b) => a - b) }; setReview({ ...review, session: ns }); await db.put('sessions', ns); await reload();
  };
  const takeCovers = (s: Span) => !!cmp?.section && s.t0 >= cmp.section.start - 0.3 && s.t1 <= cmp.section.end + 0.3;
  const guide = phase === 'recording' ? (pitchMode === 'shape' ? 'Your voice is drawn in terracotta, moved into the reciter\'s range so the shapes can be compared. Follow the rises and falls; you do not need the same pitch.' : 'Your voice is drawn at its actual pitch. If it sits lower or higher than the reciter\'s, that is your natural range: follow the shape.')
    : phase === 'review' ? 'Soft shading marks where your melody sat higher or lower than the reciter\'s. Phrase numbers below the chart show close or practise; tap one to practise it.'
    : selection ? `Practising ${clock(selection.t0)}–${clock(selection.t1)}: listen to the reciter, then record just this part.`
    : 'The olive line is the reciter\'s voice: higher on the chart means a higher pitch. Listen first, then press record. Tap a phrase number under the chart to practise one phrase.';

  return (
    <div className={`studio phase-${phase}`}>
      <header className="topbar">
        <Brand />
        <div className="who-pill">
          <span className="avatar" aria-hidden>{(ref.name.trim() || 'ق').charAt(0).toUpperCase()}</span>
          <div className="who">
            <input className="who-name" value={ref.name} placeholder="Reciter's name" onChange={e => onRename({ name: e.target.value })} aria-label="Reciter name" data-testid="reciter-name" autoFocus={intro} />
            <input className="who-title" value={ref.title} placeholder="Recording title" onChange={e => onRename({ title: e.target.value })} aria-label="Recording title" />
          </div>
          <button className="icon-btn" onClick={onVoices} disabled={recording} aria-label="Your voices" title="Your voices"><ChevronIcon /></button>
        </div>
        <span className="ref-meta" data-testid="ref-meta">{clock(dur)}</span>
        <div className="top-actions">
          <button className="ghost-btn hide-sm" onClick={onVoices} disabled={recording}>Change voice</button>
          <button className="ghost-btn" onClick={() => { rp.pause(); up.pause(); onStartOver(); }} disabled={recording} data-testid="start-over" title="Start over"><RestartIcon /><span className="lbl">Start over</span></button>
          <button className="icon-btn" onClick={() => onDetails('settings')} disabled={recording} aria-label="Settings" title="Settings"><GearIcon /></button>
        </div>
      </header>

      {intro && <div className="intro-strip"><span>The voice signature is ready. {ref.name ? 'Press record when you\'re ready.' : 'Add the reciter\'s name above, then press record when you\'re ready.'}</span><button className="pill" onClick={onIntroDone}>Start training</button></div>}

      <section className="stage" ref={stageRef}>
        <div className="legend-row">
          <span className="lg"><i className="dot-ref" />Reference voice</span>
          {userShown && <span className="lg"><i className="dot-user" />Your voice</span>}
          {userShown && <span className="pm" role="radiogroup" aria-label="Compare"><button role="radio" aria-checked={pitchMode === 'shape'} className={pitchMode === 'shape' ? 'on' : ''} onClick={() => setPitchMode('shape')} title="Relative: each voice measured from its own natural pitch, so you compare the melody's shape" data-testid="mode-relative">Melody shape</button><button role="radio" aria-checked={pitchMode === 'exact'} className={pitchMode === 'exact' ? 'on' : ''} onClick={() => setPitchMode('exact')} title="Absolute: your actual pitch compared with the reciter's, in Hz and cents" data-testid="mode-absolute">Actual pitch</button></span>}
          <span className="spacer" />
          <span className="pm levels" role="radiogroup" aria-label="How much the chart shows">
            <button role="radio" aria-checked={level === 'guided'} className={level === 'guided' ? 'on' : ''} onClick={() => setLayers({ ...GUIDED })} data-testid="level-guided" title="The two voices, the phrases and where you are">Guided</button>
            <button role="radio" aria-checked={level === 'detailed'} className={level === 'detailed' ? 'on' : ''} onClick={() => setLayers({ ...DETAILED })} data-testid="level-detailed" title="Adds notes and their names, held notes, high and low voice, loudness and time at pitch">Detailed</button>
            <button className="ext" onClick={() => onDetails('voice')} disabled={recording} data-testid="level-explore" title="Hz, pitch confidence, spectrogram and all measurements">Explore ↗</button>
          </span>
          <LayersMenu layers={layers} onChange={setLayers} showCount={level === 'custom'} />
          <button className={`howto-btn ${howto ? 'on' : ''}`} onClick={() => setHowto(!howto)} aria-expanded={howto} aria-controls="howto">How to read</button>
          {inStep && phase === 'recording' && <span className="status-chip in-step" role="status">✓ In step</span>}
          {phase === 'recording' && <span className="status-chip rec-badge" role="status"><i />{mode === 'along' ? 'Live feedback' : 'Practice run'} · {clock(elapsed)}</span>}
        </div>
        {phase === 'recording' && micIssues.length > 0 && <div className="mic-issues" role="status" aria-live="polite" data-testid="mic-issues">{micIssues.map(i => <p key={i.kind}>{i.text}</p>)}</div>}
        {level === 'guided' && <p className="guide-line" data-testid="guide-line">{guide}</p>}
        {facts && <div className="chart-facts" data-testid="chart-facts">
          <span><b>{facts.lo}–{facts.hi} Hz</b> range <em>({facts.span.toFixed(1)} semitones)</em></span>
          {facts.home && <span>home <b>{facts.home.hz} Hz</b> <em>{facts.home.note}</em></span>}
          <span className="hide-sm" title="Share of the recitation's pitched time in the low, middle and high voice"><span className="regbar" aria-hidden="true"><i className="lo" style={{ flex: facts.reg.low }} /><i className="mid" style={{ flex: facts.reg.middle }} /><i className="hi" style={{ flex: facts.reg.high }} /></span>low <b>{Math.round(facts.reg.low * 100)}%</b> · middle <b>{Math.round(facts.reg.middle * 100)}%</b> · high <b>{Math.round(facts.reg.high * 100)}%</b></span>
          <span title={facts.holds ? `Held notes (0.45 s or longer): ${facts.holds}, the longest ${facts.longest.toFixed(1)} s` : undefined}><b>{facts.notes}</b> notes{facts.holds > 0 && <> · <b>{facts.holds}</b> held</>}</span>
          {noteScore && <span className="fact-score" data-testid="notes-on-pitch"><b>{noteScore.ok} of {noteScore.n}</b> notes on pitch</span>}
          {summary?.score && <span className="fact-score"><b>{summary.score.close} of {summary.score.total}</b> phrases close</span>}
        </div>}
        {howto && <div className="howto" id="howto" role="dialog" aria-label="How to read the chart">
          <button className="x" onClick={() => setHowto(false)} aria-label="Close">×</button>
          <ul>
            <li><i className="k-line" /><span><b>Height is pitch</b> in Hz (left scale). Hover anywhere for the exact Hz and note of both voices and how far apart they are.</span></li>
            <li><i className="k-band" /><span><b>Loudness</b> is the soft band around the line, and the lane underneath (the reciter filled, you as a line).</span></li>
            <li><i className="k-dash" /><span><b>Resting pitches</b>: the dashed lines are the pitches the reciter holds notes on, found from the recording itself (no fixed scale assumed). <em>home</em> is the one used most.</span></li>
            <li><i className="k-prof" /><span><b>Time at pitch</b> (right edge): how long each voice spends at each pitch. If your outline sits lower or is narrower than the reciter's, you see it at once.</span></li>
            <li><i className="k-join" /><span><b>Dotted joins</b> bridge brief breaks where the voice stops for a moment (a consonant such as ت or ك, or a quick stop). No pitch exists there, so none is drawn. Longer gaps are pauses and breaths.</span></li>
            <li><i className="k-reg" /><span><b>High and low voice</b>: the warm band at the top is the reciter's high voice, the cool band at the bottom the low voice, and the clear middle is the home pitch ± 3.5 semitones. The strip above the chart shows how much time is spent in each.</span></li>
            <li><i className="k-note" /><span><b>Notes</b>: each note the reciter holds is a block at its pitch, named (D3, E3…; cents shown when it sits between two piano notes, as in many maqams). After a take, or live while you record, a note shows <b>✓</b> when you sang it within half a semitone, or how far off you were: <b>+0.8</b> means 0.8 semitones too high. Turn them off with <em>Notes</em>.</span></li>
            <li><i className="k-show" /><span><b>Show ▾</b> (above the chart) turns each layer on or off: hover details, the current-note highlight, note boxes, note names, brackets, the high / low bands, the higher / lower shading, markers, the loudness lane and the time-at-pitch outline. <em>Just the voices</em> leaves only the two lines. Your choice is remembered.</span></li>
            <li><i className="k-now" /><span><b>The note sounding now</b> lights up while the recitation plays or you record: it fills from left to right like a karaoke bar, and the dark tag above it names it, with its Hz and whether it is in the high, middle or low voice. The chart shows about 12 seconds and scrolls with the voice; use + / − / Fit to zoom. While you recite, your own tag shows ✓ when you are on that note, or how many semitones you are above (+) or below (−) it.</span></li>
            <li><i className="k-hold" /><span><b>Brackets</b> mark held notes with how long they last and whether the voice stayed steady or used vibrato.</span></li>
            <li><i className="k-peak" /><span><b>▲ ▼ labels</b> give each phrase's highest and lowest pitch in Hz.</span></li>
            <li><i className="k-num" /><span><b>Numbered phrases</b> along the bottom, with the pauses between them. After a take they turn green (close) or terracotta (practise). Hover one for its details; tap it to practise it, or drag across the chart to pick any part. Zoom with + / − or ⌘/Ctrl + scroll.</span></li>
          </ul>
        </div>}
        <VoiceRibbon track={track} phrases={A.phrases} getUser={getUser} getPlayheads={getPlayheads} getFollow={getFollow}
          active={rp.playing || up.playing || recording} markers={phase === 'review' && R ? R.insights : []} activeMarker={active?.id ?? null}
          onMarker={(id, x) => setActive(id ? { id, x } : null)} selection={selection} onSelect={s => { setSelection(s); setActive(null); }}
          onSeek={t => { if (recording) return; if (up.playing) { up.seek(toUser(t)); } else rp.seek(t); if (selection && (t < selection.t0 || t > selection.t1)) setSelection(null); }}
          a4={settings.a4Hz} recording={phase === 'recording'} verdicts={phase === 'review' ? verdicts : null} layers={layers}
          section={recording ? practice.current && (practice.current.t0 > 0 || practice.current.t1 < dur) ? practice.current : null : null}
          height={typeof window !== 'undefined' && window.innerWidth < 700 ? 380 : Math.max(460, Math.min(680, window.innerHeight * 0.62))} />
        <div className="transport-row">
          <button className="listen-btn" onClick={() => (rp.playing ? rp.pause() : playRef(selection))} disabled={!refBlob || recording} aria-label={rp.playing ? 'Pause reference' : 'Play reference'} data-testid="play-ref">{rp.playing ? <PauseIcon /> : <PlayIcon />}{rp.playing ? 'Pause' : selection ? 'Listen to this part' : 'Listen to the reciter'}</button>
          <span className="tr-time">{clock(rp.time)} / {clock(dur)}</span>
          <span className="spacer" />
          <span className="speed-label">Speed</span>
          <div className="speeds" role="radiogroup" aria-label="Playback speed" title="Slow the voice down to follow its pitch and intensity on the chart (the pitch itself is unchanged)">
            {SPEEDS.map(r => <button key={r} role="radio" aria-checked={rp.rate === r} className={rp.rate === r ? 'on' : ''} disabled={recording} onClick={() => { rp.setRate(r); up.setRate(r); }} data-testid={`speed-${r}`}>{r}×</button>)}
          </div>
          {selection && <button className={`chip-btn ${rp.loop ? 'on' : ''}`} onClick={() => { rp.setLoop(!rp.loop); up.setLoop(!rp.loop); }} aria-pressed={rp.loop} disabled={recording}>Loop</button>}
        </div>
        {!selection && !recording && marks.length > 0 && <div className="hint-line marks difficult" data-testid="difficult-list">Marked difficult: {marks.map(m => { const pi = phraseOf(A.phrases, m); return <button key={`${m.t0}`} className="time-chip" onClick={() => selectSpan(m)}>{clock(m.t0)}{pi >= 0 ? ` · phrase ${pi + 1}` : ''}</button>; })}</div>}
        {selection && !recording && phase !== 'processing' && <PhrasePanel phrases={A.phrases} sel={selection} verdict={selVerdict} mode={cmode} attempts={attempts} bookmarked={markIdx >= 0} looping={rp.loop}
          act={{ select: sp => selectSpan(sp), ref: () => { rp.setLoop(false); void playRef(selection); }, slow: () => { rp.setLoop(true); void playRef(selection, 0.75); }, loop: () => { rp.setLoop(!rp.loop); up.setLoop(false); },
            mine: review && userBlob && takeCovers(selection) ? () => void playMine(selection) : null, both: review && userBlob && refBlob && takeCovers(selection) ? () => void both(selection) : null,
            record: () => { if (phase === 'ready' || phase === 'review') void start(); }, bookmark: toggleBookmark,
            exclude: review && selVerdict ? () => void toggleExclude(selVerdict.index) : null, close: () => { setSelection(null); rp.setLoop(false); }, openAttempt: id => { const t = sessions.find(x => x.id === id); if (t) void openTake(t, true); } }} />}
        {activeIns && <InsightCard i={activeIns} x={active!.x} width={stageRef.current?.clientWidth ?? 800} onClose={() => setActive(null)}
          onRef={() => playRef({ t0: activeIns.t0, t1: activeIns.t1 })} onMine={() => playMine({ t0: activeIns.t0, t1: activeIns.t1 })} onBoth={() => both({ t0: activeIns.t0, t1: activeIns.t1 })}
          onSlow={() => { setSelection({ t0: activeIns.t0, t1: activeIns.t1 }); rp.setLoop(true); void playRef({ t0: activeIns.t0, t1: activeIns.t1 }, 0.75); }}
          onPractise={() => practise(activeIns)} />}
        {proc && <div className="processing" role="status" aria-live="polite"><div className="pr-text">{proc.text}</div><div className="thin-bar"><i style={{ width: `${proc.f * 100}%` }} /></div></div>}
      </section>

      {err && <div className="soft-note center" role="alert">{err}</div>}
      {takesOpen && <TakesSheet attempts={attempts} sessions={sessions} current={phase === 'review' ? review?.session.id ?? null : null} onOpen={s => void openTake(s)} onDelete={s => void deleteTake(s)} onClose={() => setTakesOpen(false)} />}

      <footer className="dock">
        {phase === 'review' ? <>
          <button className="dock-btn" onClick={() => void playMine(selection)} disabled={!userBlob} data-testid="replay-mine">{up.playing ? <PauseIcon /> : <PlayIcon />} Hear mine</button>
          <button className="dock-btn" onClick={() => void both(selection)} disabled={!userBlob || !refBlob}>Reciter, then me</button>
          <button className="rec-main" onClick={start} aria-label="Record again" data-testid="record"><span className="rm-dot" /></button>
          <button className="dock-btn" onClick={() => onDetails('comparison', review?.session.id)}>Explore details</button>
          <button className="dock-btn subtle" onClick={() => setTakesOpen(true)} data-testid="your-takes">Your takes · {sessions.length}</button>
          <button className="dock-btn subtle" onClick={reset}>Reset</button>
        </> : recording ? <>
          <div className="dock-hint">{mode === 'along' ? `Live feedback · recite with the reciter${rp.rate !== 1 ? ` at ${rp.rate}×` : ''}` : 'Practice run · recite at your own pace'}</div>
          <button className="rec-main recording" onClick={() => void stop(true)} aria-label="Stop recording" data-testid="stop" disabled={phase === 'starting'}><span className="rm-sq" /></button>
          <button className="dock-btn subtle" onClick={() => void stop(false)} disabled={phase === 'starting'}>Discard</button>
        </> : <>
          <div className="modes" role="radiogroup" aria-label="Practice mode">
            <button role="radio" aria-checked={mode === 'alone'} className={mode === 'alone' ? 'on' : ''} onClick={() => setMode('alone')}>Practice run<small>recite on your own, analysis at the end</small></button>
            <button role="radio" aria-checked={mode === 'along'} className={mode === 'along' ? 'on' : ''} onClick={() => setMode('along')}>Live feedback<small>reciter plays, your voice drawn on the chart</small></button>
          </div>
          <button className="rec-main" onClick={start} disabled={phase !== 'ready' || mic === 'none'} aria-label="Start recording" data-testid="record"><span className="rm-dot" /></button>
          <div className="pre">
            <div className={`mic mic-${mic}`}>{mic === 'granted' ? 'Microphone ready' : mic === 'denied' ? 'Microphone blocked: allow it in your browser settings' : mic === 'none' ? 'No microphone access in this browser' : 'Your browser will ask for the microphone'}</div>
            {mic !== 'none' && <MicCheck fmin={settings.fminHz} fmax={settings.fmaxHz} onDone={g => { if (g) setMic('granted'); }} />}
            {mode === 'along' && <label className="phones"><input type="checkbox" checked={phones} onChange={e => setPhones(e.target.checked)} /> Using headphones {!phones && <em>(echo reduction on)</em>}</label>}
            {selection ? <div className="practice-chip">Practising {clock(selection.t0)}–{clock(selection.t1)} <button onClick={() => setSelection(null)} aria-label="Practise the whole recitation">×</button></div>
              : <div className="hint-line">Tip: drag across the curve or tap a phrase to practise just that part.</div>}
          </div>
          {sessions.length > 0 && <div className="corner-btns"><button className="dock-btn subtle" onClick={() => setTakesOpen(true)} data-testid="your-takes">Your takes · {sessions.length}</button><button className="dock-btn subtle" onClick={() => onDetails('voice')}>Explore details</button></div>}
        </>}
      </footer>

      {phase === 'review' && summary && <section className="analysis" data-testid="analysis">
        <h2 className="display small">Your recitation analysis</h2>
        <p className="headline" data-testid="headline">{summary.headline}</p>
        {review.session.stoppedEarly && <p className="mode-line" data-testid="stopped-early">You stopped at about {clock(review.session.stoppedEarly.at)} of a passage that runs to {clock(review.session.stoppedEarly.end)}: only the part you recited is compared.</p>}
        <p className="mode-line" data-testid="compare-mode">{cmode === 'relative' ? 'Compared by melody shape: each voice is measured from its own natural pitch, so the difference between your register and the reciter\'s does not count against you.' : 'Compared by actual pitch: the exact frequencies (Hz, cents), including the natural difference between your voice and the reciter\'s.'}{' '}
          <button className="text-btn" onClick={() => setPitchMode(cmode === 'relative' ? 'exact' : 'shape')}>{cmode === 'relative' ? 'Compare actual pitch instead' : 'Compare melody shape instead'}</button></p>
        {review && (() => { const q = review.user.analysis.quality; const how = q.backgroundMeasured === false || !Number.isFinite(q.snrDb) ? '' : q.snrDb >= 25 ? ' · your voice stands out clearly from the background' : q.snrDb >= 15 ? ' · your voice stands out from the background, but not by much' : ' · the background is almost as loud as your voice'; return <p className="rec-quality" data-testid="rec-quality">Recording quality: <b>{q.rating}</b>{how}{q.clippingPct > 0.1 ? ' · some moments were too loud and got distorted' : ''}. This is about the recording, not your recitation.</p>; })()}
        {cmode === 'absolute' && review && Math.abs(review.session.comparison.registerOffsetSemis) >= 2 && <p className="soft-note">Your voice naturally sits about {Math.round(Math.abs(review.session.comparison.registerOffsetSemis))} semitones {review.session.comparison.registerOffsetSemis < 0 ? 'lower' : 'higher'} than the reciter's. Matching their exact pitch is optional: aim for it only where it is comfortable, and never strain.</p>}
        <div className="acards">
          <div className="acard">
            <h3><ChartIcon />Melodic contour similarity</h3>
            <div className="score">
              <div><Ring pct={summary.score?.pct ?? null} /><div className="ring-cap">{summary.score ? `${summary.score.close} of ${summary.score.total} phrases close` : 'Too little voiced audio to score'}</div></div>
              <ul className="checks">{CHECKS.map(c => { const n = c.kinds.map(k => R!.insights.filter(i => i.kind === k).length); const total = n.reduce((a, b) => a + b, 0); const st = summary.score ? (total ? 'no' : 'ok') : 'na';
                const detail = st === 'na' ? 'not measured' : !total ? 'no issues found' : c.kinds.length > 1 ? [n[0] && `${n[0]} higher`, n[1] && `${n[1]} lower`].filter(Boolean).join(', ') + (total === 1 ? ' spot' : ' spots') : `${total} ${total === 1 ? 'spot' : 'spots'} to review`;
                return <li key={c.label}><span className={`ck ${st}`} aria-hidden>{st === 'ok' ? '✓' : st === 'no' ? '!' : '–'}</span><span>{c.label}<small>{detail}</small></span></li>; })}</ul>
            </div>
          </div>
          <div className="acard">
            <h3><BulbIcon />Key insights</h3>
            <ul className="sum-lines">{summary.lines.map(l => <li key={l.kind + l.text}><i style={{ background: MARK_COLOR[l.kind] }} /><span className="sl-text">{l.text}</span>
              {l.items.length > 0 && <span className="sl-chips">{l.items.map(it => <button key={it.id} className="time-chip" onClick={() => openInsight(it)}>{clock(it.t0)}{it.phrase != null ? ` · phrase ${it.phrase + 1}` : ''}</button>)}</span>}</li>)}</ul>
          </div>
          <div className="acard">
            <h3><LeafIcon />Improvement tip</h3>
            {tip ? <>
              <p className="tip-text">{tip.improvement}</p>
              <p className="tip-ex">{tip.exercise}</p>
              <div className="tip-actions"><button className="pill" onClick={() => practise(tip)}>Practise this section</button><button className="ghost-btn" onClick={() => openInsight(tip)}>Show at {clock(tip.t0)}</button></div>
            </> : R && !R.passage.related ? <p className="tip-text">Record the same passage as the reciter, or select the part you recited before recording, then compare again.</p>
              : summary.score ? <p className="tip-text">You followed the reciter closely in every part that could be measured. Try a longer passage next, or practise at 1× if you slowed it down.</p>
              : <p className="tip-text">There was not enough clear voice to suggest anything. Record in a quiet room, about a hand-span from the microphone.</p>}
          </div>
        </div>
        <p className="fine">This compares vocal patterns (pitch, timing and melody) with one reciter. It does not judge Tajweed, makharij, pronunciation or the correctness of a recitation; please learn those from a qualified teacher.</p>
      </section>}
    </div>
  );
}

const CHECKS: { kinds: Insight['kind'][]; label: string }[] = [
  { kinds: ['higher', 'lower'], label: 'Pitch alignment' }, { kinds: ['transition'], label: 'Smooth transitions' },
  { kinds: ['sustained'], label: 'Steady held notes' }, { kinds: ['phrase'], label: 'Phrasing and breath' },
];

function Ring({ pct }: { pct: number | null }) {
  const r = 50, c = 2 * Math.PI * r; const f = pct == null ? 0 : Math.max(0, Math.min(100, pct)) / 100;
  return (
    <div className="ring" role="img" aria-label={pct == null ? 'Match not scored' : `Overall match ${pct} percent`}>
      <svg viewBox="0 0 118 118" width="118" height="118"><defs><linearGradient id="ring-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" style={{ stopColor: 'var(--t-ref)' }} /><stop offset="1" style={{ stopColor: 'var(--t-ring-end)' }} /></linearGradient></defs>
        <circle cx="59" cy="59" r={r} fill="none" stroke="var(--t-sel-soft)" strokeWidth="7" />
        <circle cx="59" cy="59" r={r} fill="none" stroke="url(#ring-g)" strokeWidth="7" strokeLinecap="round" strokeDasharray={`${c * f} ${c}`} transform="rotate(-90 59 59)" style={{ transition: 'stroke-dasharray .8s ease' }} /></svg>
      <b><span>{pct == null ? '–' : <>{pct}<small>%</small></>}</span></b>
    </div>
  );
}

function InsightCard({ i, x, width, onClose, onRef, onMine, onBoth, onSlow, onPractise }: { i: Insight; x: number; width: number; onClose: () => void; onRef: () => void; onMine: () => void; onBoth: () => void; onSlow: () => void; onPractise: () => void }) {
  const cw = Math.min(360, width - 24); const left = Math.max(12, Math.min(width - cw - 12, x - cw / 2));
  return (
    <div className="insight" style={{ left, width: cw }} role="dialog" aria-label={`${i.title} at ${clock(i.t0)}`} data-testid="insight-card">
      <button className="x" onClick={onClose} aria-label="Close">×</button>
      <div className="in-head"><i style={{ background: MARK_COLOR[i.kind] }} />At {clock(i.t0)}{i.phrase != null ? ` · phrase ${i.phrase + 1}` : ''} — {KIND_LABEL[i.kind]}</div>
      <p className="in-obs">{i.observation}</p>
      <div className="in-compare"><div><i className="dot-ref" /><span>Reciter</span><p>{i.reference}</p></div><div><i className="dot-user" /><span>You</span><p>{i.you}</p></div></div>
      {i.why && <><div className="in-label">Why it may matter</div><p>{i.why}</p></>}
      {i.kind !== 'match' && <><div className="in-label">What to do next</div><p>{i.improvement}</p><div className="in-label">Practise</div><p>{i.exercise}</p></>}
      <div className="in-actions"><button onClick={onRef}>▶ Reciter</button><button onClick={onMine}>▶ Mine</button><button onClick={onBoth}>Both</button><button onClick={onSlow}>Slow loop</button><button className="gold" onClick={onPractise}>Practise this</button></div>
    </div>
  );
}

function pushVoiced(L: Live, hz: number) { L.voiced.push(hz); if (L.voiced.length >= 25 && (L.voiced.length % 10 === 0 || !Number.isFinite(L.userMed))) { const s = L.voiced.slice(-1500).sort((a, b) => a - b); L.userMed = s[s.length >> 1]; } }
const dbNorm = (db: number) => Math.max(0, Math.min(1, (db + 55) / 40));
function smoothLive(v: Float32Array) { const o = new Float32Array(v.length); for (let i = 0; i < v.length; i++) { if (!Number.isFinite(v[i])) { o[i] = NaN; continue; } let s = 0, n = 0; for (let j = i - 2; j <= i + 2; j++) if (j >= 0 && j < v.length && Number.isFinite(v[j])) { s += v[j]; n++; } o[i] = s / n; } return o; }

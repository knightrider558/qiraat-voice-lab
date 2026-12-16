import React, { useEffect, useRef, useState } from 'react';
import { useApp, fmt, downloadBlob } from '../components/common';
import { DEFAULT_SETTINGS, db, Profile, Session, Settings } from '../../store/db';
import { analyzeInWorker } from '../../audio/audio';
import { DEFAULT_CONFIG } from '../../dsp/types';
import { toJSONSafe, fromJSONSafe } from '../../dsp/serialize';
import { describeHz } from '../../dsp/notes';
import { ThemeSettings } from './ThemeSettings';
import { THEMES, DEFAULT_THEME, ThemeChoice, applyTheme, loadThemeChoice, T, rgba } from '../theme';
import { PaletteIcon, MicIcon, TargetIcon, BoxIcon, PulseIcon, InfoIcon, CheckIcon, CrossIcon, UndoIcon } from '../studio/icons';

type SecId = 'look' | 'voice' | 'feedback' | 'storage' | 'check' | 'about';
type K = keyof Settings;
type Check = { hz: number; got: number; err: number };

const VOICE_KEYS: K[] = ['fminHz', 'fmaxHz', 'maxAperiodicity', 'minPauseMs', 'a4Hz'];
const FEEDBACK_KEYS: K[] = ['liveFeedback', 'showDeviation', 'deviationCents', 'compareMode', 'spectroMaxHz'];
const TEST_TONES = [82.41, 110, 146.83, 196, 261.63, 349.23, 440, 659.25];

// voice-range presets (the pitch the analysis looks for); "Everyone" is the default
const VOICES = [
  { id: 'everyone', label: 'Everyone', note: 'Any voice', lo: 60, hi: 900 },
  { id: 'men', label: 'Men', note: 'Deeper voices', lo: 55, hi: 500 },
  { id: 'women', label: 'Women', note: 'Higher voices', lo: 110, hi: 1000 },
  { id: 'children', label: 'Children', note: 'Highest voices', lo: 140, hi: 1100 },
];
const LANES = [{ name: 'Men usually', lo: 75, hi: 400, tone: 'lo' }, { name: 'Women usually', lo: 150, hi: 800, tone: 'hi' }, { name: 'Children usually', lo: 200, hi: 1000, tone: 'ref' }];
const R_LO = 40, R_HI = 1200;
const posOf = (hz: number) => Math.log(hz / R_LO) / Math.log(R_HI / R_LO);
const hzAt = (p: number) => R_LO * Math.pow(R_HI / R_LO, p);

const clarityWord = (v: number) => v <= 0.2 ? 'Strict' : v <= 0.3 ? 'Fairly strict' : v <= 0.4 ? 'Balanced' : v <= 0.5 ? 'Relaxed' : 'Very relaxed';
const driftWord = (c: number) => c <= 80 ? 'Strict' : c <= 140 ? 'Balanced' : c <= 200 ? 'Relaxed' : 'Very relaxed';
const steps = (c: number) => `${fmt(c / 100, c % 100 ? 1 : 0)} note step${c === 100 ? '' : 's'}`;
const lowWord = (hz: number) => hz < 70 ? 'very deep' : hz < 110 ? 'deep' : hz < 160 ? 'low' : 'medium';
const highWord = (hz: number) => hz >= 850 ? 'very high' : hz >= 600 ? 'high' : hz >= 400 ? 'fairly high' : 'medium';
const bytes = (n: number) => n < 1e6 ? `${fmt(n / 1e3, 0)} KB` : n < 1e9 ? `${fmt(n / 1e6, 1)} MB` : `${fmt(n / 1e9, 1)} GB`;

export function SettingsPage() {
  const { settings: s, setSettings, reload, toast, profiles, sessions } = useApp();
  const [sec, setSec] = useState<SecId>('look');
  const [theme, setThemeState] = useState<ThemeChoice>(() => loadThemeChoice());
  const setTheme = (c: ThemeChoice) => { setThemeState(c); applyTheme(c); };
  const [est, setEst] = useState<{ usage?: number; quota?: number } | null>(null); const [persisted, setPersisted] = useState<boolean | null>(null);
  const [offline, setOffline] = useState<{ ok: boolean | null; text: string }>({ ok: null, text: 'Checking…' });
  const [diag, setDiag] = useState<Check[] | null>(null); const [running, setRunning] = useState(false);
  const root = useRef<HTMLDivElement>(null); const tabs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    navigator.storage?.estimate?.().then(setEst).catch(() => {}); navigator.storage?.persisted?.().then(setPersisted).catch(() => {});
    if (location.protocol === 'file:') setOffline({ ok: true, text: 'Opened as a file, so everything is already inside it.' });
    else if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) setOffline({ ok: false, text: 'This browser can\'t keep an offline copy.' });
    else navigator.serviceWorker.getRegistration().then(r => setOffline(r?.active ? { ok: true, text: 'Saved on this device. It works without internet.' } : { ok: null, text: 'Open the app once more while online to finish.' })).catch(() => setOffline({ ok: false, text: 'Not available here.' }));
  }, []);

  const set = <k extends K>(k: k, v: Settings[k]) => setSettings({ ...s, [k]: v });
  const resetKeys = (keys: K[]) => setSettings({ ...s, ...Object.fromEntries(keys.map(k => [k, DEFAULT_SETTINGS[k]])) });
  const changed = (k: K) => s[k] !== DEFAULT_SETTINGS[k];
  const themeChanged = theme.id !== DEFAULT_THEME || Object.keys(theme.picks).length > 0;
  const dirty: Record<SecId, boolean> = { look: themeChanged, voice: VOICE_KEYS.some(changed), feedback: FEEDBACK_KEYS.some(changed), storage: false, check: false, about: false };
  const preset = VOICES.find(v => v.lo === s.fminHz && v.hi === s.fmaxHz);
  const worst = diag && diag.length === TEST_TONES.length ? Math.max(...diag.map(d => Math.abs(d.err))) : null;

  const SECTIONS: { id: SecId; label: string; icon: React.ReactNode; summary: string }[] = [
    { id: 'look', label: 'Look', icon: <PaletteIcon />, summary: `${THEMES[theme.id].name}${Object.keys(theme.picks).length ? ' · your colours' : ''}` },
    { id: 'voice', label: 'Your voice', icon: <MicIcon />, summary: `${preset ? preset.label : 'Your own range'} · ${s.fminHz}–${s.fmaxHz} Hz` },
    { id: 'feedback', label: 'Practice feedback', icon: <TargetIcon />, summary: `Tips ${s.liveFeedback ? 'on' : 'off'} · ${driftWord(s.deviationCents).toLowerCase()}` },
    { id: 'storage', label: 'Storage & backup', icon: <BoxIcon />, summary: `${est?.usage != null ? `${bytes(est.usage)} used` : 'On this device'}${offline.ok ? ' · works offline' : ''}` },
    { id: 'check', label: 'Check the app', icon: <PulseIcon />, summary: running ? 'Checking…' : worst == null ? 'Not checked yet' : worst <= 5 ? 'All notes spot on' : 'Some notes were off' },
    { id: 'about', label: 'About', icon: <InfoIcon />, summary: 'What it does and doesn\'t judge' },
  ];
  const go = (id: SecId, focus = false) => {
    setSec(id); if (focus) tabs.current[id]?.focus();
    const r = root.current; if (r && r.getBoundingClientRect().top < 0) r.scrollIntoView({ block: 'start' });
  };
  const onKey = (e: React.KeyboardEvent) => {
    const i = SECTIONS.findIndex(x => x.id === sec), d = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return; e.preventDefault(); go(SECTIONS[(i + d + SECTIONS.length) % SECTIONS.length].id, true);
  };

  const backup = () => downloadBlob(new Blob([JSON.stringify({ format: 'qiraat-voice-lab/backup', exportedAt: new Date().toISOString(), note: 'Analyses and sessions only; audio files are not included.', profiles: profiles.map(p => toJSONSafe(p, { dropSpectrogram: true })), sessions: sessions.map(x => toJSONSafe(x)) })], { type: 'application/json' }), `qiraat-voice-lab-backup-${new Date().toISOString().slice(0, 10)}.json`);
  const restore = async (f: File) => {
    try { const raw = JSON.parse(await f.text()); if (raw.format !== 'qiraat-voice-lab/backup') throw new Error('this is not a Qiraat Voice Lab backup file');
      for (const p of raw.profiles) { const x = fromJSONSafe<Profile>(p); if (!(await db.get('profiles', x.id))) await db.put('profiles', { ...x, audioId: (await db.getBlob(x.audioId ?? '')) ? x.audioId : null }); }
      for (const q of raw.sessions ?? []) { const x = fromJSONSafe<Session>(q); if (!(await db.get('sessions', x.id))) await db.put('sessions', x); }
      await reload(); toast('Backup restored', 'good'); } catch (e: any) { toast(`Could not restore: ${e?.message || e}`, 'warn'); }
  };
  const selfTest = async () => {
    setRunning(true); const out: Check[] = []; setDiag([]);
    try {
      for (const hz of TEST_TONES) {
        const sr = 16000, n = sr; const x = new Float32Array(n); let ph = 0;
        for (let i = 0; i < n; i++) { ph += (2 * Math.PI * hz) / sr; x[i] = 0.4 * (Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.3 * Math.sin(3 * ph)); }
        const a = await analyzeInWorker(x, { fileName: `test-${hz}.wav`, mimeType: 'audio/wav', sizeBytes: 0, durationSec: 1, channels: 1, analysisSampleRate: sr, isVideo: false }, { ...DEFAULT_CONFIG, a4Hz: s.a4Hz }).promise;
        out.push({ hz, got: a.pitch.median, err: 1200 * Math.log2(a.pitch.median / hz) }); setDiag([...out]);
      }
    } finally { setRunning(false); }
  };
  const resetAll = () => { setSettings({ ...DEFAULT_SETTINGS }); setTheme({ id: DEFAULT_THEME, picks: {} }); toast('All settings are back to their defaults', 'good'); };
  const anyDirty = Object.values(dirty).some(Boolean);
  const cur = SECTIONS.find(x => x.id === sec)!;

  return (
    <div className="page settings-page" ref={root}>
      <header className="page-head"><div><h1>Settings</h1><p className="sub">Saved as you go, only in this browser.</p></div></header>
      <div className="set">
        <nav className="set-nav" role="tablist" aria-orientation="vertical" aria-label="Settings sections" onKeyDown={onKey}>
          {SECTIONS.map(x => <button key={x.id} ref={el => { tabs.current[x.id] = el; }} role="tab" id={`set-tab-${x.id}`} aria-controls="set-panel" aria-selected={sec === x.id} tabIndex={sec === x.id ? 0 : -1}
            className={`set-tab ${sec === x.id ? 'on' : ''}`} onClick={() => go(x.id)} data-testid={`set-${x.id}`}>
            <span className="set-ico">{x.icon}</span><span className="set-lbl"><b>{x.label}</b><small>{x.summary}</small></span>
            {dirty[x.id] && <i className="set-dot" title="Changed from the default" aria-label="changed" />}
          </button>)}
          {anyDirty && <button className="mini-reset set-reset-all" onClick={resetAll} data-testid="reset-all"><UndoIcon /> Reset all settings</button>}
        </nav>
        <section className="set-panel" id="set-panel" role="tabpanel" aria-labelledby={`set-tab-${sec}`} data-testid={`panel-${sec}`}>
          <div className="set-panel-head"><span className="set-ico big">{cur.icon}</span><div><h2>{cur.label}</h2><p>{INTRO[sec]}</p></div>
            {sec === 'look' && themeChanged && <button className="btn sm" onClick={() => setTheme({ id: DEFAULT_THEME, picks: {} })} data-testid="theme-reset"><UndoIcon /> Reset to default</button>}
            {(sec === 'voice' || sec === 'feedback') && dirty[sec] && <button className="btn sm" onClick={() => resetKeys(sec === 'voice' ? VOICE_KEYS : FEEDBACK_KEYS)} data-testid={`reset-${sec}`}><UndoIcon /> Reset to default</button>}
          </div>

          {sec === 'look' && <ThemeSettings choice={theme} set={setTheme} />}

          {sec === 'voice' && <>
            <div className="sgroup">
              <Row title="Voice range" value={`${s.fminHz}–${s.fmaxHz} Hz`} changed={changed('fminHz') || changed('fmaxHz')} onReset={() => resetKeys(['fminHz', 'fmaxHz'])}
                hint={<>Looks for voices from <b>{lowWord(s.fminHz)}</b> to <b>{highWord(s.fmaxHz)}</b>. If the reciter and you have different kinds of voice, keep <b>Everyone</b>.</>}
                tech={`Pitch search range ${s.fminHz}–${s.fmaxHz} Hz (${describeHz(s.fminHz, s.a4Hz).label} to ${describeHz(s.fmaxHz, s.a4Hz).label})`}>
                <div className="choice four" role="radiogroup" aria-label="Voice range presets">
                  {VOICES.map(v => <button key={v.id} role="radio" aria-checked={preset?.id === v.id} className={preset?.id === v.id ? 'on' : ''} onClick={() => setSettings({ ...s, fminHz: v.lo, fmaxHz: v.hi })} data-testid={`voice-${v.id}`}>
                    <b>{v.label}{v.id === 'everyone' && <em>Default</em>}</b><small>{v.note}</small></button>)}
                </div>
                <VoiceRange lo={s.fminHz} hi={s.fmaxHz} onChange={(lo, hi) => setSettings({ ...s, fminHz: lo, fmaxHz: hi })} />
              </Row>
            </div>
            <div className="sgroup">
              <Row title="How clear a sound must be to count as voice" value={clarityWord(s.maxAperiodicity)} changed={changed('maxAperiodicity')} onReset={() => resetKeys(['maxAperiodicity'])}
                hint="Strict leaves breathy or rough sounds out of the pitch line. Relaxed keeps more of them, but may add a few stray readings."
                tech={`Aperiodicity limit ${fmt(s.maxAperiodicity, 2)}`}>
                <Slider value={s.maxAperiodicity} min={0.1} max={0.6} step={0.01} onChange={v => set('maxAperiodicity', v)} left="Strict" right="Relaxed" label="How clear a sound must be" valueText={clarityWord(s.maxAperiodicity)} testid="clarity" />
              </Row>
              <Row title="Silence that starts a new phrase" value={`${fmt(s.minPauseMs / 1000, 2)} s`} changed={changed('minPauseMs')} onReset={() => resetKeys(['minPauseMs'])}
                hint="A quiet gap at least this long ends one phrase and starts the next."
                tech={`Minimum pause ${s.minPauseMs} ms`}>
                <Slider value={s.minPauseMs} min={100} max={1000} step={10} onChange={v => set('minPauseMs', v)} left="Short breaths count" right="Only long pauses" label="Silence that starts a new phrase" valueText={`${fmt(s.minPauseMs / 1000, 2)} seconds`} testid="pause" />
              </Row>
            </div>
            <details className="sgroup more" open={changed('a4Hz') || undefined}>
              <summary><b>More</b><span>Note-name tuning</span></summary>
              <Row title="Tuning for note names" value={`A = ${s.a4Hz} Hz`} changed={changed('a4Hz')} onReset={() => resetKeys(['a4Hz'])}
                hint="Note names like G3 are worked out from A = 440 Hz, the usual standard. Change this only if you know a recording is tuned differently."
                tech="Reference pitch A4">
                <div className="stepper"><button className="btn sm" onClick={() => set('a4Hz', Math.max(400, s.a4Hz - 0.5))} aria-label="Lower by half a hertz">−</button>
                  <input type="number" min={400} max={480} step={0.5} value={s.a4Hz} onChange={e => { const v = +e.target.value; if (Number.isFinite(v) && v >= 400 && v <= 480) set('a4Hz', v); }} aria-label="Tuning for note names, in hertz" />
                  <button className="btn sm" onClick={() => set('a4Hz', Math.min(480, s.a4Hz + 0.5))} aria-label="Raise by half a hertz">+</button><span className="muted small">Hz</span></div>
              </Row>
            </details>
          </>}

          {sec === 'feedback' && <>
            <div className="sgroup">
              <Row title="Show tips while I record" hint="A short hint appears under the chart, at most once every 3 seconds." changed={changed('liveFeedback')} onReset={() => resetKeys(['liveFeedback'])}
                aside={<Switch on={s.liveFeedback} onChange={v => set('liveFeedback', v)} label="Show tips while I record" testid="sw-tips" />} />
              <Row title="Shade where my melody drifts" hint="Soft colour on the chart where your voice went higher or lower than the reciter's." changed={changed('showDeviation')} onReset={() => resetKeys(['showDeviation'])}
                aside={<Switch on={s.showDeviation} onChange={v => set('showDeviation', v)} label="Shade where my melody drifts" testid="sw-shade" />} />
              <Row title="How far off before it counts" value={`${driftWord(s.deviationCents)} · ${steps(s.deviationCents)}`} changed={changed('deviationCents')} onReset={() => resetKeys(['deviationCents'])}
                hint="One note step is the gap between two neighbouring piano keys. The picture shows what gets marked."
                tech={`Deviation threshold ${s.deviationCents} cents`}>
                <DriftPicture cents={s.deviationCents} shade={s.showDeviation} />
                <Slider value={s.deviationCents} min={50} max={300} step={10} onChange={v => set('deviationCents', v)} left="Strict: small slips count" right="Relaxed: only big slips" label="How far off before it counts" valueText={`${driftWord(s.deviationCents)}, ${steps(s.deviationCents)}`} testid="drift" />
              </Row>
            </div>
            <div className="sgroup">
              <div className="sgroup-head"><b>In Explore details</b><span>How the detailed pages start out.</span></div>
              <Row title="Compare voices by" changed={changed('compareMode')} onReset={() => resetKeys(['compareMode'])} tech="Relative contour or absolute Hz">
                <Choice value={s.compareMode} onChange={v => set('compareMode', v)} label="Compare voices by" options={[
                  { v: 'relative', label: 'Melody shape', note: 'Works for any voice: a man and a woman can match' },
                  { v: 'absolute', label: 'Exact pitch', note: 'The same notes at the same height' }]} />
              </Row>
              <Row title="Sound picture shows" changed={changed('spectroMaxHz')} onReset={() => resetKeys(['spectroMaxHz'])} tech={`Spectrogram up to ${s.spectroMaxHz / 1000} kHz`}>
                <Choice value={s.spectroMaxHz} onChange={v => set('spectroMaxHz', v)} label="Sound picture shows" options={[
                  { v: 2000, label: 'The voice', note: 'Clearest view of the voice' },
                  { v: 4000, label: 'Voice and tone', note: 'Adds the brightness of the sound' },
                  { v: 8000, label: 'Everything', note: 'Includes hiss and breath' }]} />
              </Row>
            </div>
          </>}

          {sec === 'storage' && <>
            <div className="status-tiles">
              <Status ok={offline.ok} title="Works offline" text={offline.text} />
              <Status ok title="Private" text="Nothing leaves this device. The app never sends your audio anywhere." />
              <Status ok={persisted} title="Kept safe" text={persisted == null ? 'This browser doesn\'t say whether it may clear saved data.' : persisted ? 'Your browser has agreed not to clear your saved voices.' : 'Your browser may clear saved data if space runs low.'}
                action={persisted === false && navigator.storage?.persist ? <button className="btn xs" onClick={async () => setPersisted(await navigator.storage.persist())} data-testid="persist">Ask to keep it</button> : null} />
            </div>
            <div className="sgroup">
              <div className="space">
                <div className="space-head"><b>Space used</b><span>{est?.usage != null ? `${bytes(est.usage)}${est.quota ? ` of about ${bytes(est.quota)} this browser allows` : ''}` : 'Unknown'}</span></div>
                <div className="space-bar"><i style={{ width: `${est?.usage != null && est.quota ? Math.max(1.5, Math.min(100, (est.usage / est.quota) * 100)) : 0}%` }} /></div>
                <p className="srow-hint">{profiles.filter(p => p.kind === 'reference').length} reciter voice{profiles.filter(p => p.kind === 'reference').length === 1 ? '' : 's'} · {sessions.length} practice take{sessions.length === 1 ? '' : 's'}</p>
              </div>
            </div>
            <div className="action-tiles">
              <button className="action-tile" onClick={backup} data-testid="backup"><b>Save a backup</b><small>A file with your voices' analyses and practice history. The recordings themselves are not included.</small></button>
              <label className="action-tile"><b>Restore a backup</b><small>Adds voices and takes from a backup file. Nothing here is overwritten.</small><input type="file" hidden accept=".json" onChange={e => e.target.files?.[0] && restore(e.target.files[0])} /></label>
              <button className="action-tile danger" onClick={async () => { if (confirm('Delete every voice, recording and practice take from this browser? This cannot be undone.')) { await db.clear(); await reload(); toast('Everything was deleted from this browser'); } }}>
                <b>Delete everything</b><small>Removes every voice, recording and take from this browser. This can't be undone.</small></button>
            </div>
          </>}

          {sec === 'check' && <div className="sgroup check">
            <p className="srow-hint">The app makes {TEST_TONES.length} test notes, from very low to high, silently inside this browser, and reads their pitch the same way it reads a recitation. Each dot should land in the green "spot on" zone. Nothing is played aloud.</p>
            <button className="btn primary" onClick={selfTest} disabled={running} data-testid="selftest">{running ? `Checking note ${(diag?.length ?? 0) + 1} of ${TEST_TONES.length}…` : diag?.length ? 'Check again' : 'Run the check'}</button>
            <Tuner rows={diag ?? []} a4={s.a4Hz} total={TEST_TONES.length} running={running} />
            {worst != null && !running && <p className={`verdict ${worst <= 5 ? 'good' : 'warn'}`} data-testid="selftest-verdict">{worst <= 5
              ? <><CheckIcon /> All {TEST_TONES.length} test notes were read spot on. The biggest slip was {fmt(worst, 1)} hundredths of a note step, far too small to hear.</>
              : <>Some test notes were off by more than 5 hundredths of a note step (the biggest {fmt(worst, 1)}). Pitch readings may be less exact in this browser.</>}</p>}
          </div>}

          {sec === 'about' && <div className="about-cols">
            <div className="about-col does"><h3>What the app does</h3><ul>
              <li><CheckIcon /><span>Measures how high or low the voice is, moment by moment. Where the sound is silent, noisy or unclear, it leaves a gap instead of guessing. <i className="srow-tech">(pitch method: YIN)</i></span></li>
              <li><CheckIcon /><span>Shows Western note names, like G3, as a handy way to describe pitch.</span></li>
              <li><CheckIcon /><span>Keeps every recording exactly as it is, only on this device.</span></li>
            </ul></div>
            <div className="about-col never"><h3>What it never does</h3><ul>
              <li><CrossIcon /><span>Judge tajweed. A close melody never means the recitation is correct.</span></li>
              <li><CrossIcon /><span>Name the maqam by itself. A knowledgeable listener can add a label.</span></li>
              <li><CrossIcon /><span>Treat note names as a religious judgement, or as a target for recitation.</span></li>
              <li><CrossIcon /><span>Copy, imitate or create any reciter's voice. Reference recordings are kept as they are.</span></li>
            </ul></div>
          </div>}
        </section>
      </div>
    </div>
  );
}

const INTRO: Record<SecId, string> = {
  look: 'Colours for the whole app, including the chart.',
  voice: 'What kind of voices to listen for. Used when you add a voice, and when you press "Analyse again" in Explore details. Voices already analysed keep their settings.',
  feedback: 'How the app marks your practice.',
  storage: 'Everything is kept in this browser on this device.',
  check: 'A quick test that pitch readings are exact in this browser.',
  about: 'What the measurements mean, and what they don\'t.',
};

function Row({ title, value, hint, tech, changed, onReset, aside, children }: { title: string; value?: string; hint?: React.ReactNode; tech?: string; changed?: boolean; onReset?: () => void; aside?: React.ReactNode; children?: React.ReactNode }) {
  return <div className={`srow ${aside ? 'inline' : ''}`}>
    <div className="srow-text">
      <div className="srow-title"><b>{title}</b>{value && <span className="srow-value">{value}</span>}
        {changed && onReset && <button className="mini-reset" onClick={onReset} aria-label={`Back to default: ${title}`}><UndoIcon /> default</button>}</div>
      {hint && <p className="srow-hint">{hint}</p>}
    </div>
    {aside}
    {children && <div className="srow-body">{children}</div>}
    {tech && <p className="srow-tech">({tech})</p>}
  </div>;
}

function Switch({ on, onChange, label, testid }: { on: boolean; onChange: (v: boolean) => void; label: string; testid?: string }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} className={`switch ${on ? 'on' : ''}`} onClick={() => onChange(!on)} data-testid={testid}><i /></button>;
}

function Slider({ value, min, max, step, onChange, left, right, label, valueText, testid }: { value: number; min: number; max: number; step: number; onChange: (v: number) => void; left: string; right: string; label: string; valueText: string; testid?: string }) {
  return <div className="slider">
    <input type="range" min={min} max={max} step={step} value={value} onChange={e => onChange(+e.target.value)} aria-label={label} aria-valuetext={valueText}
      style={{ '--p': `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties} data-testid={testid} />
    <div className="slider-ends"><span>{left}</span><span>{right}</span></div>
  </div>;
}

function Choice<V extends string | number>({ value, options, onChange, label }: { value: V; options: { v: V; label: string; note: string }[]; onChange: (v: V) => void; label: string }) {
  return <div className={`choice ${options.length === 3 ? 'three' : ''}`} role="radiogroup" aria-label={label}>
    {options.map(o => <button key={String(o.v)} role="radio" aria-checked={o.v === value} className={o.v === value ? 'on' : ''} onClick={() => onChange(o.v)}><b>{o.label}</b><small>{o.note}</small></button>)}
  </div>;
}

/** Two thumbs on one deep-to-high scale, with where men's, women's and children's voices usually sit. */
function VoiceRange({ lo, hi, onChange }: { lo: number; hi: number; onChange: (lo: number, hi: number) => void }) {
  const move = (which: 'lo' | 'hi', v: number) => {
    const hz = hzAt(v / 1000);
    if (which === 'lo') onChange(Math.round(Math.min(200, Math.max(40, hz)) / 5) * 5, hi);
    else onChange(lo, Math.round(Math.min(1200, Math.max(300, hz)) / 10) * 10);
  };
  return <div className="vrange">
    <div className="vrange-lanes" aria-hidden>{LANES.map(l => <span key={l.name} className={`lane ${l.tone}`} style={{ left: `${posOf(l.lo) * 100}%`, width: `${(posOf(l.hi) - posOf(l.lo)) * 100}%` }}>{l.name}</span>)}</div>
    <div className="vrange-track" style={{ '--a': `${posOf(lo) * 100}%`, '--b': `${posOf(hi) * 100}%` } as React.CSSProperties}>
      <input type="range" min={0} max={1000} value={Math.round(posOf(lo) * 1000)} onChange={e => move('lo', +e.target.value)} aria-label="Deepest voice to listen for" aria-valuetext={`${lo} hertz, ${lowWord(lo)}`} data-testid="range-lo" />
      <input type="range" min={0} max={1000} value={Math.round(posOf(hi) * 1000)} onChange={e => move('hi', +e.target.value)} aria-label="Highest voice to listen for" aria-valuetext={`${hi} hertz, ${highWord(hi)}`} data-testid="range-hi" />
    </div>
    <div className="vrange-scale" aria-hidden>{[50, 100, 200, 400, 800].map(hz => <span key={hz} style={{ left: `${posOf(hz) * 100}%` }}>{hz}</span>)}</div>
    <div className="slider-ends"><span>← deeper</span><span>Hz</span><span>higher →</span></div>
  </div>;
}

/** A small example: the reciter's line, the allowed band around it, and your line shaded where it goes beyond. */
function DriftPicture({ cents, shade }: { cents: number; shade: boolean }) {
  const W = 320, H = 74, N = 160, tol = 3 + ((cents - 50) / 250) * 15;
  const xs = Array.from({ length: N + 1 }, (_, i) => (i / N) * W);
  const ref = xs.map(x => H / 2 + 9 * Math.sin(x / 38));
  const you = xs.map((x, i) => ref[i] + 15 * Math.sin(x / 21 + 0.6) * (0.55 + 0.45 * Math.sin(x / 57)));
  const line = (ys: number[]) => xs.map((x, i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${ys[i].toFixed(1)}`).join('');
  const band = line(ref.map(y => y - tol)) + xs.slice().reverse().map((x, i) => `L${x.toFixed(1)} ${(ref[N - i] + tol).toFixed(1)}`).join('') + 'Z';
  let off = 0; const fills: React.ReactNode[] = [];
  for (let i = 0; i < N; i++) {
    if (Math.abs(you[i] - ref[i]) <= tol) continue; off++;
    if (shade) fills.push(<path key={i} d={`M${xs[i]} ${ref[i]}L${xs[i + 1]} ${ref[i + 1]}L${xs[i + 1]} ${you[i + 1]}L${xs[i]} ${you[i]}Z`} fill={you[i] < ref[i] ? rgba(T.user, 0.3) : rgba(T.lo, 0.32)} />);
  }
  return <figure className="drift">
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
      <path d={band} fill={rgba(T.ref, 0.12)} />{fills}
      <path d={line(ref)} fill="none" stroke={T.ref} strokeWidth="2.2" /><path d={line(you)} fill="none" stroke={T.user} strokeWidth="1.8" />
    </svg>
    <figcaption><span><i style={{ background: T.ref }} />Reciter, with the allowed band</span><span><i style={{ background: T.user }} />You</span>
      <b>{shade ? `${Math.round((off / N) * 100)}% of this example is marked` : 'Shading is off'}</b></figcaption>
  </figure>;
}

/** Self-test results as a tuner: each test note is a dot; the green zone is "spot on" (within 5 cents). */
function Tuner({ rows, a4, total, running }: { rows: Check[]; a4: number; total: number; running: boolean }) {
  const span = 20;
  const waiting = TEST_TONES.slice(rows.length); // notes not read yet: an empty ruler each, so the card shows what will happen
  return <div className={`tuner ${rows.length ? '' : 'idle'}`} data-testid={rows.length ? 'selftest-results' : undefined}>
    <div className="tuner-head"><span /><span className="tuner-axis"><em>too low</em><em>spot on</em><em>too high</em></span><span /></div>
    {rows.map(d => { const n = describeHz(d.hz, a4), x = Math.max(-span, Math.min(span, d.err)), ok = Math.abs(d.err) <= 5;
      return <div className="tune-row" key={d.hz}>
        <span className="tune-note"><b>{n.label}</b> {Math.round(d.hz)} Hz</span>
        <span className="tune-ruler"><i className="tune-zone" style={{ left: `${50 - (5 / span) * 50}%`, width: `${(5 / span) * 100}%` }} /><i className="tune-mid" />
          <b className={`tune-dot ${ok ? 'ok' : 'off'}`} style={{ left: `${50 + (x / span) * 50}%` }} /></span>
        <span className={`tune-val ${ok ? 'good-text' : 'warn-text'}`}>{d.err > 0 ? '+' : ''}{fmt(d.err, 1)}</span>
      </div>; })}
    {rows.length < total && waiting.map((hz, k) => <div className={`tune-row ${running && k === 0 ? 'pending' : 'waiting'}`} key={hz}>
      <span className="tune-note"><b>{describeHz(hz, a4).label}</b> {Math.round(hz)} Hz</span>
      <span className="tune-ruler"><i className="tune-zone" style={{ left: `${50 - (5 / span) * 50}%`, width: `${(5 / span) * 100}%` }} /><i className="tune-mid" /></span><span /></div>)}
    <p className="srow-tech">(difference in hundredths of a note step: cents)</p>
  </div>;
}

function Status({ ok, title, text, action }: { ok: boolean | null; title: string; text: string; action?: React.ReactNode }) {
  return <div className={`status-tile ${ok ? 'ok' : ok === false ? 'no' : 'wait'}`}>
    <span className="status-ico">{ok ? <CheckIcon /> : ok === false ? '!' : '…'}</span>
    <div><b>{title}</b><small>{text}</small>{action}</div>
  </div>;
}

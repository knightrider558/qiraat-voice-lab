import React, { useEffect, useState } from 'react';
import { useApp, fmt, downloadBlob } from '../components/common';
import { DEFAULT_SETTINGS, db, Profile, Session } from '../../store/db';
import { analyzeInWorker } from '../../audio/audio';
import { DEFAULT_CONFIG } from '../../dsp/types';
import { toJSONSafe, fromJSONSafe } from '../../dsp/serialize';
import { ThemeSettings } from './ThemeSettings';

export function SettingsPage() {
  const { settings, setSettings, reload, toast, profiles, sessions } = useApp(); const s = settings;
  const num = (k: keyof typeof s, min: number, max: number, step = 1) => <input type="number" min={min} max={max} step={step} value={s[k] as number} onChange={e => { const v = +e.target.value; if (Number.isFinite(v) && v >= min && v <= max) setSettings({ ...s, [k]: v }); }} />;
  const [est, setEst] = useState<{ usage?: number; quota?: number } | null>(null); const [persisted, setPersisted] = useState<boolean | null>(null);
  const [sw, setSw] = useState<string>('checking…'); const [diag, setDiag] = useState<{ hz: number; got: number; err: number }[] | null>(null); const [running, setRunning] = useState(false);
  useEffect(() => {
    navigator.storage?.estimate?.().then(setEst).catch(() => {}); navigator.storage?.persisted?.().then(setPersisted).catch(() => {});
    if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) setSw(location.protocol === 'file:' ? 'Opened as a local file: everything is inside this one file, so no download or service worker is needed.' : 'Service workers are not supported here.');
    else navigator.serviceWorker.getRegistration().then(r => setSw(r?.active ? 'Installed: the app is cached and works offline.' : 'Not installed yet. Reload once while online to cache the app.')).catch(() => setSw('Unavailable'));
  }, []);

  const backup = () => downloadBlob(new Blob([JSON.stringify({ format: 'qiraat-voice-lab/backup', exportedAt: new Date().toISOString(), note: 'Analyses and sessions only; audio files are not included.', profiles: profiles.map(p => toJSONSafe(p, { dropSpectrogram: true })), sessions: sessions.map(x => toJSONSafe(x)) })], { type: 'application/json' }), `qiraat-voice-lab-backup-${new Date().toISOString().slice(0, 10)}.json`);
  const restore = async (f: File) => {
    try { const raw = JSON.parse(await f.text()); if (raw.format !== 'qiraat-voice-lab/backup') throw new Error('Not a backup file');
      for (const p of raw.profiles) { const x = fromJSONSafe<Profile>(p); if (!(await db.get('profiles', x.id))) await db.put('profiles', { ...x, audioId: (await db.getBlob(x.audioId ?? '')) ? x.audioId : null }); }
      for (const q of raw.sessions ?? []) { const x = fromJSONSafe<Session>(q); if (!(await db.get('sessions', x.id))) await db.put('sessions', x); }
      await reload(); toast('Backup restored', 'good'); } catch (e: any) { toast(`Restore failed: ${e?.message || e}`, 'warn'); }
  };
  const selfTest = async () => {
    setRunning(true); const out: { hz: number; got: number; err: number }[] = [];
    for (const hz of [82.41, 110, 146.83, 196, 261.63, 349.23, 440, 659.25]) {
      const sr = 16000, n = sr; const x = new Float32Array(n); let ph = 0;
      for (let i = 0; i < n; i++) { ph += (2 * Math.PI * hz) / sr; x[i] = 0.4 * (Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.3 * Math.sin(3 * ph)); }
      const a = await analyzeInWorker(x, { fileName: `test-${hz}.wav`, mimeType: 'audio/wav', sizeBytes: 0, durationSec: 1, channels: 1, analysisSampleRate: sr, isVideo: false }, { ...DEFAULT_CONFIG, a4Hz: s.a4Hz }).promise;
      out.push({ hz, got: a.pitch.median, err: 1200 * Math.log2(a.pitch.median / hz) });
    }
    setDiag(out); setRunning(false);
  };

  return (
    <div className="page">
      <header className="page-head"><div><h1>Settings</h1><p className="sub">All settings are stored only in this browser.</p></div></header>
      <div className="grid two">
        <ThemeSettings />
        <section className="card form"><h2>Analysis parameters</h2>
          <p className="muted small">Changes apply to new imports and to “Re-analyse”. Every profile keeps the exact parameters it was analysed with.</p>
          <label>Lowest expected pitch (Hz){num('fminHz', 40, 200)}</label>
          <label>Highest expected pitch (Hz){num('fmaxHz', 300, 1200)}</label>
          <label>Maximum aperiodicity for voiced frames (0.1–0.6){num('maxAperiodicity', 0.1, 0.6, 0.01)}</label>
          <label>Minimum pause that splits phrases (ms){num('minPauseMs', 100, 1000, 10)}</label>
          <label>Tuning reference A4 (Hz){num('a4Hz', 400, 480, 0.5)}</label>
          <button className="btn ghost" onClick={() => setSettings({ ...DEFAULT_SETTINGS })}>Reset to defaults</button>
        </section>
        <section className="card form"><h2>Training & display</h2>
          <label className="chk"><input type="checkbox" checked={s.liveFeedback} onChange={e => setSettings({ ...s, liveFeedback: e.target.checked })} /> Show live text hints while recording (at most one every 3 s)</label>
          <label className="chk"><input type="checkbox" checked={s.showDeviation} onChange={e => setSettings({ ...s, showDeviation: e.target.checked })} /> Highlight deviation regions</label>
          <label>Deviation threshold (cents){num('deviationCents', 50, 300, 10)}</label>
          <label>Default spectrogram range<select value={s.spectroMaxHz} onChange={e => setSettings({ ...s, spectroMaxHz: +e.target.value })}>{[2000, 4000, 8000].map(v => <option key={v} value={v}>0–{v / 1000} kHz</option>)}</select></label>
          <label>Default comparison mode<select value={s.compareMode} onChange={e => setSettings({ ...s, compareMode: e.target.value as any })}><option value="relative">Relative contour</option><option value="absolute">Absolute Hz</option></select></label>
        </section>
        <section className="card"><h2>Offline & storage</h2>
          <div className="kv wide small"><span>Offline status</span><b>{sw}</b>
            <span>Storage used</span><b>{est?.usage != null ? `${(est.usage / 1e6).toFixed(1)} MB${est.quota ? ` of ${(est.quota / 1e9).toFixed(1)} GB available` : ''}` : 'unknown'}</b>
            <span>Persistent storage</span><b>{persisted == null ? 'unknown' : persisted ? 'granted' : <>not granted <button className="btn xs" onClick={async () => setPersisted(await navigator.storage.persist())}>Request</button></>}</b>
            <span>Network use</span><b>None. The app makes no network requests; audio never leaves this device.</b></div>
          <div className="row"><button className="btn" onClick={backup}>Export backup (JSON)</button><label className="btn">Restore backup<input type="file" hidden accept=".json" onChange={e => e.target.files?.[0] && restore(e.target.files[0])} /></label>
            <button className="btn danger" onClick={async () => { if (confirm('Delete ALL profiles, recordings and sessions from this browser? This cannot be undone.')) { await db.clear(); await reload(); toast('All local data deleted'); } }}>Delete all data</button></div>
        </section>
        <section className="card"><h2>Diagnostics: pitch detector self-test</h2>
          <p className="muted small">Generates harmonic test tones with known frequencies here in the browser and runs them through the same analysis pipeline. Errors should be within a few cents.</p>
          <button className="btn" onClick={selfTest} disabled={running} data-testid="selftest">{running ? 'Running…' : 'Run self-test'}</button>
          {diag && <table className="small" data-testid="selftest-results"><thead><tr><th>Expected</th><th>Measured</th><th>Error</th></tr></thead><tbody>{diag.map(d => <tr key={d.hz}><td>{d.hz} Hz</td><td>{fmt(d.got, 2)} Hz</td><td className={Math.abs(d.err) > 5 ? 'warn-text' : 'good-text'}>{d.err > 0 ? '+' : ''}{fmt(d.err, 2)}¢</td></tr>)}</tbody></table>}
        </section>
        <section className="card"><h2>About these measurements</h2>
          <ul className="small">
            <li>Pitch is estimated with the YIN algorithm. Where the signal is silent, noisy or ambiguous, the app leaves a gap instead of guessing a value.</li>
            <li>Western note names are an analytical reference. They are not a religious judgement or a target for recitation.</li>
            <li>Tajweed correctness is not assessed. Melodic similarity never implies correct recitation.</li>
            <li>Maqam is never classified automatically; an expert can add a label to a profile.</li>
            <li>The app does not synthesise or imitate any reciter's voice. Reference recordings are kept as they are.</li>
          </ul>
        </section>
      </div>
    </div>
  );
}

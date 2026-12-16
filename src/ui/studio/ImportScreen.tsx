import React, { useRef, useState } from 'react';
import { importFile, fetchMediaUrl, UnsupportedMediaError, UrlImportError, Job } from '../../audio/audio';
import { db, newProfile, Profile, Settings } from '../../store/db';
import { configFromSettings } from '../pages/Library';
import type { Analysis } from '../../dsp/types';
import { Sparkline } from './Sparkline';
import { Brand } from './icons';

const STEPS = ['Extracting the audio', 'Listening to the voice', 'Drawing its signature'];
const stepOf = (stage: string) => (/decod|extract|download/i.test(stage) ? 0 : /spectro|characteristic|done/i.test(stage) ? 2 : 1);

export function ImportScreen({ settings, voices, onImported, onOpen, onCancel }: { settings: Settings; voices: Profile[]; onImported: (p: Profile) => void; onOpen: (id: string) => void; onCancel?: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null); const [url, setUrl] = useState(''); const [over, setOver] = useState(false);
  const [busy, setBusy] = useState<{ name: string; step: number; fraction: number } | null>(null); const [err, setErr] = useState<string | null>(null);
  const job = useRef<Job<Analysis> | null>(null); const cancelled = useRef(false);

  const analyse = async (file: File) => {
    setErr(null); cancelled.current = false; setBusy({ name: file.name, step: 0, fraction: 0 });
    const j = importFile(file, configFromSettings(settings), (stage, fraction) => setBusy({ name: file.name, step: stepOf(stage), fraction }));
    job.current = j;
    try {
      const a = await j.promise; const audioId = `audio-${Date.now().toString(36)}`; await db.putBlob(audioId, file);
      const p = newProfile(a, 'reference', { audioId, audioMime: file.type || null, category: 'Reciters' }); await db.put('profiles', p);
      setBusy(null); onImported(p);
    } catch (e: any) {
      setBusy(null); if (cancelled.current || e?.name === 'AbortError') return;
      setErr(e instanceof UnsupportedMediaError ? e.message : `Something went wrong while analysing this recording (${e?.message || e}).`);
    }
  };
  const fromUrl = async () => {
    if (!url.trim()) return; setErr(null); setBusy({ name: url, step: 0, fraction: 0 });
    try { const f = await fetchMediaUrl(url, fr => setBusy({ name: url, step: 0, fraction: fr * 0.9 })); await analyse(f); }
    catch (e: any) { setBusy(null); setErr(e instanceof UrlImportError ? e.message : `Could not fetch that link (${e?.message || e}).`); }
  };

  return (
    <div className="import">
      {onCancel && <button className="ghost-link back" onClick={onCancel}>← Back to studio</button>}
      <Brand />
      <h1 className="display">Choose a <em className="hl">voice</em> to learn from.</h1>
      <p className="lede">Bring a recitation you admire. We'll visualize its vocal journey.</p>

      {busy ? (
        <div className="import-progress" role="status" aria-live="polite">
          <div className="ip-name">{busy.name}</div>
          <ol>{STEPS.map((s, i) => <li key={s} className={i < busy.step ? 'done' : i === busy.step ? 'now' : ''}>{s}</li>)}</ol>
          <div className="thin-bar"><i style={{ width: `${Math.max(4, ((busy.step + busy.fraction) / 3) * 100)}%` }} /></div>
          <button className="ghost-link" onClick={() => { cancelled.current = true; job.current?.cancel(); setBusy(null); }}>Cancel</button>
        </div>
      ) : (
        <>
          <div className={`dropzone ${over ? 'over' : ''}`} onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
            onDrop={e => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files?.[0]; if (f) void analyse(f); }}
            onClick={() => fileRef.current?.click()} role="button" tabIndex={0} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && fileRef.current?.click()}>
            <div className="dz-icon" aria-hidden><svg viewBox="0 0 48 24" width="64"><defs><linearGradient id="dz-wave" x1="0" x2="1"><stop offset="0" style={{ stopColor: 'var(--t-ref)' }} /><stop offset=".55" style={{ stopColor: 'var(--t-wave-end)' }} /><stop offset="1" style={{ stopColor: 'var(--t-user)' }} /></linearGradient></defs><path className="only-vivid" d="M2 12 Q8 2 14 12 T26 12 T38 12 T46 12" fill="none" stroke="url(#dz-wave)" strokeWidth="2" strokeLinecap="round" /><path className="not-vivid" d="M2 12 Q8 2 14 12 T26 12 T38 12 T46 12" fill="none" stroke="var(--t-ref)" strokeWidth="2" strokeLinecap="round" /></svg></div>
            <div className="dz-main">Drop an audio or video recording</div>
            <div className="dz-sub">or <u>choose a file</u> · MP3, WAV, M4A, AAC, OGG, MP4, WebM</div>
            <input ref={fileRef} type="file" hidden accept="audio/*,video/*,.mp3,.wav,.m4a,.aac,.ogg,.oga,.opus,.flac,.mp4,.m4v,.mov,.webm" data-testid="file-input" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void analyse(f); }} />
          </div>
          <form className="url-row" onSubmit={e => { e.preventDefault(); void fromUrl(); }}>
            <input type="url" placeholder="…or paste a YouTube link or a link to an audio or video file" value={url} onChange={e => setUrl(e.target.value)} aria-label="Media link" data-testid="url-input" />
            <button className="pill" type="submit" disabled={!url.trim()}>Fetch</button>
          </form>
          <p className="fine">YouTube and other video-site links are downloaded on this computer by the app's local helper (start it with npm start; it uses yt-dlp). Only fetch recordings you have the right to use.</p>
        </>
      )}
      {err && <div className="soft-note" role="alert">{err}</div>}

      {voices.length > 0 && !busy && <div className="voices-row">
        <div className="vr-title">Your voices</div>
        <div className="vr-list">{voices.map(v => <button key={v.id} className="voice-chip" onClick={() => onOpen(v.id)}>
          <Sparkline a={v.analysis} /><span><b>{v.name || 'Unnamed reciter'}</b><small>{v.title}</small></span></button>)}</div>
      </div>}
      <p className="privacy">Everything stays on this device. Nothing is uploaded.</p>
    </div>
  );
}

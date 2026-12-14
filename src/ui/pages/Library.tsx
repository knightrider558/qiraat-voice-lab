import React, { useMemo, useRef, useState } from 'react';
import { useApp, Progress, Empty, Modal, fmt, downloadBlob, safeName, profileLabel } from '../components/common';
import { importFile, UnsupportedMediaError } from '../../audio/audio';
import { db, newProfile, Profile } from '../../store/db';
import { DEFAULT_CONFIG, AnalysisConfig, Analysis } from '../../dsp/types';
import { toJSONSafe, fromJSONSafe } from '../../dsp/serialize';
import { describeHz } from '../../dsp/notes';
import { fmtTime } from '../viz/draw';

interface Job { id: number; name: string; stage: string; fraction: number; cancel: () => void; error?: string; }

export function configFromSettings(s: ReturnType<typeof useApp>['settings']): AnalysisConfig {
  return { ...DEFAULT_CONFIG, fminHz: s.fminHz, fmaxHz: s.fmaxHz, a4Hz: s.a4Hz, yinThreshold: s.yinThreshold, maxAperiodicity: s.maxAperiodicity, minPauseMs: s.minPauseMs };
}

export function Library() {
  const { profiles, reload, go, toast, settings } = useApp();
  const [jobs, setJobs] = useState<Job[]>([]); const [kind, setKind] = useState<'reference' | 'user'>('reference');
  const [cat, setCat] = useState('All'); const [q, setQ] = useState(''); const [editing, setEditing] = useState<Profile | null>(null);
  const [drag, setDrag] = useState(false); const fileRef = useRef<HTMLInputElement>(null); const jsonRef = useRef<HTMLInputElement>(null);
  const queue = useRef<Promise<void>>(Promise.resolve()); const dropped = useRef(new Set<number>());

  const categories = useMemo(() => ['All', ...Array.from(new Set(profiles.filter(p => p.kind === kind).map(p => p.category)))], [profiles, kind]);
  const list = profiles.filter(p => p.kind === kind && (cat === 'All' || p.category === cat) && (`${p.name} ${p.title} ${p.notes}`.toLowerCase().includes(q.toLowerCase())));

  const addFiles = (files: FileList | File[]) => {
    for (const file of Array.from(files)) {
      const id = Date.now() + Math.random();
      setJobs(j => [...j, { id, name: file.name, stage: 'Queued', fraction: 0, cancel: () => { dropped.current.add(id); setJobs(x => x.filter(y => y.id !== id)); } }]);
      queue.current = queue.current.then(async () => {
        if (dropped.current.has(id)) return;
        let cancelled = false;
        const job = importFile(file, configFromSettings(settings), (stage, fraction) => setJobs(j => j.map(x => x.id === id ? { ...x, stage, fraction } : x)));
        setJobs(j => j.map(x => x.id === id ? { ...x, cancel: () => { cancelled = true; job.cancel(); } } : x));
        try {
          const analysis = await job.promise;
          const audioId = `audio-${id}`; await db.putBlob(audioId, file);
          const p = newProfile(analysis, kind, { audioId, audioMime: file.type || null, category: kind === 'reference' ? (cat !== 'All' ? cat : 'Uncategorised') : 'My recordings' });
          await db.put('profiles', p); await reload();
          setJobs(j => j.filter(x => x.id !== id)); toast(`Analysed “${file.name}” in ${(analysis.processingMs / 1000).toFixed(1)} s`, 'good');
          setEditing(p);
        } catch (e: any) {
          if (cancelled || e?.name === 'AbortError') { setJobs(j => j.filter(x => x.id !== id)); toast(`Cancelled ${file.name}`); return; }
          setJobs(j => j.map(x => x.id === id ? { ...x, error: e instanceof UnsupportedMediaError ? e.message : `Analysis failed: ${e?.message || e}` } : x));
        }
      });
    }
  };

  const importJson = async (files: FileList) => {
    for (const f of Array.from(files)) {
      try {
        const raw = JSON.parse(await f.text());
        const items: any[] = raw?.format === 'qiraat-voice-lab/profile' ? [raw.profile] : raw?.format === 'qiraat-voice-lab/backup' ? raw.profiles : [];
        if (!items.length) throw new Error('Not a Qiraat Voice Lab profile file.');
        for (const it of items) {
          const p = fromJSONSafe<Profile>(it); const a: Analysis = p.analysis;
          if (!a?.frames?.f0 || !(a.frames.f0 instanceof Float32Array)) throw new Error('Profile has no pitch contour.');
          p.id = `${p.id}-${Date.now().toString(36)}`; p.audioId = null; p.createdAt = p.createdAt || Date.now();
          await db.put('profiles', p);
        }
        toast(`Imported ${items.length} profile(s) from ${f.name}`, 'good');
      } catch (e: any) { toast(`Could not import ${f.name}: ${e?.message || e}`, 'warn'); }
    }
    await reload();
  };

  const exportProfile = (p: Profile) => {
    const payload = { format: 'qiraat-voice-lab/profile', exportedAt: new Date().toISOString(), note: 'Analysis data only. The original audio is not included and never leaves your device.', profile: toJSONSafe(p, { dropSpectrogram: true }) };
    downloadBlob(new Blob([JSON.stringify(payload)], { type: 'application/json' }), `${safeName(profileLabel(p))}.qvl.json`);
  };

  const remove = async (p: Profile) => {
    if (!confirm(`Delete “${profileLabel(p)}” and its stored audio? This cannot be undone. Training sessions that use it will also be removed.`)) return;
    await db.del('profiles', p.id); if (p.audioId) await db.del('blobs', p.audioId);
    for (const s of await db.all<any>('sessions')) if (s.refId === p.id || s.userId === p.id) await db.del('sessions', s.id);
    await reload(); toast('Deleted');
  };

  return (
    <div className="page">
      <header className="page-head"><div><h1>Reference Library</h1><p className="sub">Import recordings of reciters and scholars, or your own takes. Audio is decoded and analysed on this device.</p></div>
        <div className="actions">
          <button className="btn primary" onClick={() => fileRef.current?.click()}>＋ Import audio / video</button>
          <button className="btn" onClick={() => jsonRef.current?.click()}>Import profile JSON</button>
          <input ref={fileRef} type="file" hidden multiple accept="audio/*,video/*,.mp3,.wav,.m4a,.aac,.ogg,.oga,.opus,.flac,.mp4,.m4v,.mov,.webm" onChange={e => { e.target.files && addFiles(e.target.files); e.target.value = ''; }} data-testid="file-input" />
          <input ref={jsonRef} type="file" hidden multiple accept=".json,application/json" onChange={e => { e.target.files && importJson(e.target.files); e.target.value = ''; }} data-testid="json-input" />
        </div></header>

      <div className={`drop ${drag ? 'over' : ''}`} onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={e => { e.preventDefault(); setDrag(false); addFiles(e.dataTransfer.files); }}>
        Drop MP3, WAV, M4A, AAC, OGG, MP4 or WebM files here. Video files have their audio track extracted locally.
      </div>

      {jobs.map(j => <div className="card job" key={j.id}><div className="job-name">{j.name}</div>{j.error ? <div className="banner warn">{j.error} <button className="btn ghost sm" onClick={() => setJobs(x => x.filter(y => y.id !== j.id))}>Dismiss</button></div> : <Progress stage={j.stage} fraction={j.fraction} onCancel={j.cancel} />}</div>)}

      <div className="filters">
        <div className="seg"><button className={kind === 'reference' ? 'on' : ''} onClick={() => { setKind('reference'); setCat('All'); }}>Reference profiles ({profiles.filter(p => p.kind === 'reference').length})</button><button className={kind === 'user' ? 'on' : ''} onClick={() => { setKind('user'); setCat('All'); }}>My recordings ({profiles.filter(p => p.kind === 'user').length})</button></div>
        <select value={cat} onChange={e => setCat(e.target.value)} aria-label="Category">{categories.map(c => <option key={c}>{c}</option>)}</select>
        <input type="search" placeholder="Search name, title, notes" value={q} onChange={e => setQ(e.target.value)} aria-label="Search profiles" />
      </div>

      {list.length === 0 ? <Empty title={kind === 'reference' ? 'No reference profiles yet' : 'No recordings of your own yet'}>{kind === 'reference' ? 'Import a recitation recording to build its voice profile.' : 'Record in Live Training, or import a file while this tab is selected.'}</Empty> :
        <div className="grid cards">{list.map(p => {
          const a = p.analysis; const med = Number.isFinite(a.pitch.median) ? describeHz(a.pitch.median, a.config.a4Hz) : null;
          return <article className="card profile" key={p.id} data-testid="profile-card">
            <div className="profile-top"><div><div className="profile-name">{p.name || 'Unnamed reciter'}</div><div className="profile-title">{p.title}</div></div><span className={`badge q-${a.quality.rating}`}>{a.quality.rating} audio</span></div>
            <div className="kv"><span>Duration</span><b>{fmtTime(a.source.durationSec)}</b><span>Median pitch</span><b>{fmt(a.pitch.median)} Hz {med && `(${med.label})`}</b><span>Range</span><b>{fmt(a.pitch.p2)}–{fmt(a.pitch.p98)} Hz · {fmt(a.pitch.robustRangeSemis, 1)} st</b><span>Phrases</span><b>{a.phrases.length}</b><span>Confidence</span><b className={`conf-${a.confidence.level}`}>{a.confidence.level}</b></div>
            <div className="tags"><span className="tag">{p.category}</span>{a.source.isVideo && <span className="tag">from video</span>}{!p.audioId && <span className="tag">no audio (imported JSON)</span>}{p.maqamLabel && <span className="tag">maqam (expert): {p.maqamLabel}</span>}</div>
            <div className="card-actions">
              <button className="btn sm primary" onClick={() => go({ page: 'analysis', profileId: p.id })}>Open analysis</button>
              {p.kind === 'reference' ? <button className="btn sm" onClick={() => go({ page: 'training', profileId: p.id })}>Train</button> : <button className="btn sm" onClick={() => go({ page: 'compare', userId: p.id })}>Compare</button>}
              <button className="btn sm ghost" onClick={() => setEditing(p)}>Edit</button>
              <button className="btn sm ghost" onClick={() => exportProfile(p)}>Export JSON</button>
              <button className="btn sm ghost danger" onClick={() => remove(p)}>Delete</button>
            </div>
          </article>;
        })}</div>}

      {editing && <EditProfile p={editing} onClose={() => setEditing(null)} onSave={async np => { await db.put('profiles', np); await reload(); setEditing(null); toast('Saved', 'good'); }} categories={Array.from(new Set(profiles.map(p => p.category)))} />}
    </div>
  );
}

export function EditProfile({ p, onClose, onSave, categories }: { p: Profile; onClose: () => void; onSave: (p: Profile) => void; categories: string[] }) {
  const [f, setF] = useState(p); const set = (k: keyof Profile) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  return <Modal title="Profile details" onClose={onClose}>
    <form className="form" onSubmit={e => { e.preventDefault(); onSave(f); }}>
      <label>{p.kind === 'reference' ? 'Reciter / scholar name' : 'Name'}<input value={f.name} onChange={set('name')} placeholder="e.g. the reciter's name" autoFocus /></label>
      <label>Recording title<input value={f.title} onChange={set('title')} placeholder="e.g. Surah Al-Fatiha, Murattal" /></label>
      <label>Category<input value={f.category} onChange={set('category')} list="cats" /><datalist id="cats">{categories.map(c => <option key={c} value={c} />)}</datalist></label>
      <label>Notes<textarea value={f.notes} onChange={set('notes')} rows={2} /></label>
      <label>Maqam (expert label, optional)<input value={f.maqamLabel} onChange={set('maqamLabel')} placeholder="Entered by a knowledgeable listener; the app does not classify maqam" /></label>
      <label>Arabic transcript (optional, one line per phrase)<textarea dir="rtl" lang="ar" value={f.transcript} onChange={set('transcript')} rows={4} className="arabic" /></label>
      <div className="form-actions"><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" type="submit">Save</button></div>
    </form>
  </Modal>;
}

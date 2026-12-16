import React, { useCallback, useEffect, useRef, useState } from 'react';
import { db, syncLibrary, loadSettings, saveSettings, Profile, Session, Settings } from '../store/db';
import { diskStatus } from '../store/disk';
import { Ctx, Nav, downloadBlob, safeName, profileLabel } from './components/common';
import { AnalysisPage } from './pages/Analysis';
import { SessionView } from './pages/Compare';
import { Reports } from './pages/Reports';
import { SettingsPage } from './pages/Settings';
import { Studio } from './studio/Studio';
import { ImportScreen } from './studio/ImportScreen';
import { Sheet, StartOverSheet, VoicesSheet } from './studio/Sheets';
import { toJSONSafe } from '../dsp/serialize';

type DetailsTab = 'voice' | 'comparison' | 'sessions' | 'settings';
const KEY = 'qvl.currentRef';

export function App() {
  const [profiles, setProfiles] = useState<Profile[]>([]); const [sessions, setSessions] = useState<Session[]>([]); const [loaded, setLoaded] = useState(false);
  const [settings, setSettingsS] = useState<Settings>(loadSettings());
  const [current, setCurrent] = useState<string | null>(() => { try { return localStorage.getItem(KEY); } catch { return null; } });
  const [importing, setImporting] = useState(false); const [intro, setIntro] = useState(false);
  const [voicesOpen, setVoicesOpen] = useState(false); const [startOver, setStartOver] = useState(false); const [epoch, setEpoch] = useState(0); const [details, setDetails] = useState<{ tab: DetailsTab; sessionId?: string } | null>(null);
  const [toasts, setToasts] = useState<{ id: number; msg: string }[]>([]); const [dbError, setDbError] = useState<string | null>(null);

  const synced = useRef(false);
  const reload = useCallback(async () => {
    if (!synced.current) { // first load: bring back whatever the library folder has that this browser lost
      synced.current = true;
      const r = await syncLibrary().catch(() => null);
      if (r?.restored) setTimeout(() => toast(`Restored ${r.restored} item${r.restored === 1 ? '' : 's'} from your library folder`), 600);
    }
    try { const [p, s] = await Promise.all([db.all<Profile>('profiles'), db.all<Session>('sessions')]); setProfiles(p.sort((a, b) => b.createdAt - a.createdAt)); setSessions(s.sort((a, b) => b.createdAt - a.createdAt)); }
    catch (e: any) { setDbError(`This browser is not letting the app store data (${e?.message || e}). Everything still works, but voices won't be kept after you close the page.`); }
    setLoaded(true);
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  const refs = profiles.filter(p => p.kind === 'reference');
  const ref = refs.find(r => r.id === current) ?? refs[0] ?? null;
  const open = (id: string) => { setCurrent(id); try { localStorage.setItem(KEY, id); } catch { /* ignore */ } setImporting(false); setVoicesOpen(false); };
  const toast = useCallback((msg: string) => { const id = Date.now() + Math.random(); setToasts(t => [...t.slice(-1), { id, msg }]); setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), 3500); }, []);
  const setSettings = (s: Settings) => { setSettingsS(s); saveSettings(s); };

  // renames are applied locally at once and persisted shortly after
  const [pending, setPending] = useState<Profile | null>(null);
  useEffect(() => { if (!pending) return; const t = setTimeout(() => { void db.put('profiles', pending).then(reload); }, 500); return () => clearTimeout(t); }, [pending, reload]);
  const renameVoice = (id: string, name: string) => { const p0 = profiles.find(p => p.id === id); if (!p0) return; const np = { ...p0, name }; setProfiles(ps => ps.map(p => (p.id === id ? np : p))); setPending(np); toast(name ? `Renamed to “${name}”` : 'Name removed'); };
  const rename = (patch: Partial<Profile>) => { if (!ref) return; const np = { ...ref, ...patch }; setProfiles(ps => ps.map(p => (p.id === np.id ? np : p))); setPending(np); };

  // legacy detail pages navigate through `go`; translate into the new experience
  const go = (n: Nav) => {
    if (n.page === 'training' || n.page === 'dashboard') { if (n.profileId) open(n.profileId); setDetails(null); return; }
    if (n.page === 'compare' && n.sessionId) return setDetails({ tab: 'comparison', sessionId: n.sessionId });
    if (n.page === 'analysis') { if (n.profileId) setCurrent(n.profileId); return setDetails({ tab: 'voice' }); }
    if (n.page === 'reports') return setDetails({ tab: 'sessions' }); if (n.page === 'settings') return setDetails({ tab: 'settings' });
    if (n.page === 'library') { setDetails(null); setVoicesOpen(true); }
  };
  const nav: Nav = { page: 'analysis', profileId: ref?.id };
  const ctx = { profiles, sessions, settings, setSettings, reload, nav, go, toast: (m: string) => toast(m) };

  const exportVoice = (p: Profile) => downloadBlob(new Blob([JSON.stringify({ format: 'qiraat-voice-lab/profile', exportedAt: new Date().toISOString(), profile: toJSONSafe(p, { dropSpectrogram: true }) })], { type: 'application/json' }), `${safeName(profileLabel(p))}.qvl.json`);
  const deleteVoice = async (p: Profile) => {
    if (!confirm(`Remove “${profileLabel(p)}” and its practice history from this device? This cannot be undone.`)) return;
    await deleteTakes(sessions.filter(s => s.refId === p.id));
    await db.del('profiles', p.id); if (p.audioId) await db.del('blobs', p.audioId); await reload(); toast('Voice removed');
  };

  const deleteTake = async (s: Session) => {
    if (!confirm('Delete this take (its recording and analysis)? This cannot be undone.')) return false;
    await deleteTakes([s]); await reload(); toast('Take deleted'); return true;
  };
  const deleteTakes = async (list: Session[]) => {
    for (const s of list) { await db.del('sessions', s.id); const u = profiles.find(x => x.id === s.userId); if (u) { await db.del('profiles', u.id); if (u.audioId) await db.del('blobs', u.audioId); } }
  };
  const clearHistory = async () => {
    if (!ref) return; const mine = sessions.filter(s => s.refId === ref.id);
    if (!confirm(`Delete all ${mine.length} practice take${mine.length === 1 ? '' : 's'} for “${profileLabel(ref)}”? The reciter's voice stays. This cannot be undone.`)) return;
    await deleteTakes(mine); setStartOver(false); setEpoch(e => e + 1); await reload(); toast('Practice history cleared');
  };
  const clearAll = async () => {
    if (!confirm(`Delete ALL voices, recordings and practice history from this browser${diskStatus().state === 'on' ? ' and the library folder on this computer' : ''} and start from scratch? This cannot be undone.`)) return;
    await db.clear(); try { localStorage.removeItem(KEY); } catch { /* ignore */ }
    setCurrent(null); setIntro(false); setStartOver(false); setVoicesOpen(false); setDetails(null); setImporting(false); setEpoch(e => e + 1);
    await reload(); toast('Everything deleted. Choose a voice to start again.');
  };

  const detailSession = details?.sessionId ? sessions.find(s => s.id === details.sessionId) : sessions.find(s => s.refId === ref?.id) ?? sessions[0];

  return (
    <Ctx.Provider value={ctx as any}>
      <div className="app">
        {dbError && <div className="soft-note center">{dbError}</div>}
        {!loaded ? null : !ref || importing
          ? <ImportScreen settings={settings} voices={refs} onImported={p => { void reload().then(() => { open(p.id); setIntro(true); }); }} onOpen={open} onCancel={ref ? () => setImporting(false) : undefined} />
          : <Studio key={`${ref.id}-${epoch}`} refProfile={ref} settings={settings} sessions={sessions.filter(s => s.refId === ref.id)} reload={reload}
              onVoices={() => setVoicesOpen(true)} onStartOver={() => setStartOver(true)} onDetails={(tab, sessionId) => setDetails({ tab, sessionId })} intro={intro} onIntroDone={() => setIntro(false)} onRename={rename} onDeleteTake={deleteTake} />}
      </div>
      {voicesOpen && <VoicesSheet voices={refs} sessions={sessions} current={ref?.id ?? null} onOpen={open} onAdd={() => { setVoicesOpen(false); setImporting(true); }} onExport={exportVoice} onDelete={deleteVoice} onRename={renameVoice} onClose={() => setVoicesOpen(false)} />}
      {startOver && ref && <StartOverSheet voiceLabel={`“${profileLabel(ref)}”`} takes={sessions.filter(s => s.refId === ref.id).length} onClearHistory={() => void clearHistory()} onClearAll={() => void clearAll()} onClose={() => setStartOver(false)} />}
      {details && <Sheet title="Explore details" wide onClose={() => setDetails(null)}>
        <div className="tabs-row" role="tablist">{([['voice', 'This voice'], ['comparison', 'Comparison'], ['sessions', 'Practice history'], ['settings', 'Settings']] as [DetailsTab, string][]).map(([k, l]) =>
          <button key={k} role="tab" aria-selected={details.tab === k} className={details.tab === k ? 'on' : ''} onClick={() => setDetails({ tab: k, sessionId: details.sessionId })}>{l}</button>)}</div>
        <div className="legacy">
          {details.tab === 'voice' && <AnalysisPage />}
          {details.tab === 'comparison' && (detailSession ? <div className="page"><SessionView key={detailSession.id} session={detailSession} /></div> : <p className="fine">Record a take to see a detailed comparison.</p>)}
          {details.tab === 'sessions' && <Reports />}
          {details.tab === 'settings' && <SettingsPage />}
        </div>
      </Sheet>}
      <div className="toasts" aria-live="polite">{toasts.map(t => <div key={t.id} className="toast">{t.msg}</div>)}</div>
    </Ctx.Provider>
  );
}

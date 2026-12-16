import React, { useEffect, useState } from 'react';
import type { Profile, Session } from '../../store/db';
import { db } from '../../store/db';
import { diskStatus, onDiskStatus } from '../../store/disk';
import { Sparkline } from './Sparkline';
import { clock } from '../../dsp/insights';
import { Attempt, progressNotes } from '../../dsp/progress';
import type { Analysis } from '../../dsp/types';

export function useDiskStatus() { const [s, set] = useState(diskStatus()); useEffect(() => onDiskStatus(set), []); return s; }
const tilde = (dir: string) => dir.replace(/^\/(Users|home)\/[^/]+/, '~');

/** Where voices and takes are kept: the library folder on this computer, or this browser only. */
export function LibraryNote() {
  const d = useDiskStatus();
  return <p className="fine library-note" data-testid="library-note">
    {d.state === 'on' ? <>Saved on this computer in <b>{tilde(d.dir || '')}</b>: the recitations and your takes as audio files, with their analyses and sessions. They are reloaded whenever you open the app.</>
      : d.state === 'connecting' ? <>Connecting to the library folder…</>
      : d.state === 'error' ? <>The library folder could not be used ({d.error}). Everything is still saved in this browser and is copied to the folder the next time the app is started with <code>npm start</code>.</>
      : <>Saved in this browser only. Start the app with <code>npm start</code> to also keep everything as files in <b>Documents/Qiraat Voice Lab</b>.</>}
  </p>;
}

/** Past takes for this voice: reopen one to see its analysis and hear it again; what the takes show over time. */
export function TakesSheet({ attempts, sessions, current, onOpen, onDelete, onClose }: { attempts: Attempt[]; sessions: Session[]; current: string | null; onOpen: (s: Session) => void; onDelete: (s: Session) => void; onClose: () => void }) {
  const scores: Record<string, number | null> = {}; for (const a of attempts) scores[a.sessionId] = a.pct;
  const notes = progressNotes(attempts);
  const when = (t: number) => new Date(t).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return <Sheet title="Your takes" onClose={onClose}>
    {sessions.length > 0 && <div className="progress-notes" data-testid="progress-notes">
      <h3>Progress</h3>
      {notes.length ? <ul>{notes.map(n => <li key={n.text} className={n.kind}>{n.text}</li>)}</ul>
        : <p className="fine">Progress notes appear once you have three measured attempts at the same phrase (or three takes of the same passage). They only describe what your takes show.</p>}
    </div>}
    {sessions.length ? <ul className="take-list" data-testid="take-list">{sessions.map(s => { const us = s.comparison.userSection; const pct = scores[s.id];
      return <li key={s.id} className={s.id === current ? 'current' : ''}>
        <button className="tl-main" onClick={() => onOpen(s)} aria-label={`Open the take from ${when(s.createdAt)}`}>
          <span className={`tl-score ${pct == null ? '' : pct >= 70 ? 'good' : pct >= 40 ? 'mid' : 'low'}`}>{pct == null ? '–' : `${pct}%`}</span>
          <span><b>{when(s.createdAt)}</b><small>{s.section ? `${clock(s.section.start)}–${clock(s.section.end)} of the recitation` : 'Whole recitation'}{us ? ` · ${(us.end - us.start).toFixed(0)} s recorded` : ''}{s.id === current ? ' · open now' : ''}</small></span>
        </button>
        <button className="text-btn danger" onClick={() => onDelete(s)}>Delete</button>
      </li>; })}</ul> : <p className="fine">No takes yet. Press record to make your first one.</p>}
    <LibraryNote />
  </Sheet>;
}

export function Sheet({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); addEventListener('keydown', k); document.body.style.overflow = 'hidden'; return () => { removeEventListener('keydown', k); document.body.style.overflow = ''; }; }, [onClose]);
  return <div className="sheet-bg" onClick={onClose}><aside className={`sheet ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} onClick={e => e.stopPropagation()}>
    <div className="sheet-head"><h2>{title}</h2><button className="text-btn" onClick={onClose} aria-label="Close">Close</button></div>{children}</aside></div>;
}

/** Two ways to start from scratch: drop this voice's practice takes, or wipe everything stored in this browser. */
export function StartOverSheet({ voiceLabel, takes, onClearHistory, onClearAll, onClose }: { voiceLabel: string; takes: number; onClearHistory: () => void; onClearAll: () => void; onClose: () => void }) {
  return <Sheet title="Start over" onClose={onClose}>
    <div className="so-options">
      <button className="so-opt" onClick={onClearHistory} disabled={!takes} data-testid="clear-history">
        <b>Clear practice history</b>
        <small>{takes ? `Delete your ${takes} recorded take${takes > 1 ? 's' : ''} and their analyses for ${voiceLabel}. The reciter's voice stays.` : `No practice takes for ${voiceLabel} yet.`}</small>
      </button>
      <button className="so-opt danger" onClick={onClearAll} data-testid="clear-all">
        <b>Delete everything</b>
        <small>Remove all voices, recordings and practice history from this browser{diskStatus().state === 'on' ? ' and the library folder' : ''} and go back to the start. Your settings are kept.</small>
      </button>
    </div>
    <p className="fine">This cannot be undone. Export a voice first (Change voice → Export) if you want to keep its analysis.</p>
  </Sheet>;
}

export function VoicesSheet({ voices, sessions, current, onOpen, onAdd, onExport, onDelete, onClose }: { voices: Profile[]; sessions: Session[]; current: string | null; onOpen: (id: string) => void; onAdd: () => void; onExport: (p: Profile) => void; onDelete: (p: Profile) => void; onClose: () => void }) {
  return <Sheet title="Your voices" onClose={onClose}>
    <button className="add-voice" onClick={onAdd}>＋ Add a voice</button>
    <ul className="voice-list">{voices.map(v => { const n = sessions.filter(s => s.refId === v.id).length; return <li key={v.id} className={v.id === current ? 'current' : ''}>
      <button className="vl-main" onClick={() => onOpen(v.id)}><Sparkline a={v.analysis} w={110} h={34} /><span><b>{v.name || 'Unnamed reciter'}</b><small>{v.title} · {clock(v.analysis.source.durationSec)}{n ? ` · ${n} practice${n > 1 ? 's' : ''}` : ''}</small></span></button>
      <span className="vl-actions"><button className="text-btn" onClick={() => onExport(v)}>Export</button><button className="text-btn danger" onClick={() => onDelete(v)}>Delete</button></span></li>; })}</ul>
    <LibraryNote />
    <p className="fine">Export saves a voice's analysis (not the audio) as one file you can import elsewhere.</p>
  </Sheet>;
}

import React, { useEffect, useState } from 'react';
import type { Profile, Session } from '../../store/db';
import { db } from '../../store/db';
import { diskStatus, onDiskStatus } from '../../store/disk';
import { Sparkline } from './Sparkline';
import { DotsIcon, PencilIcon, DownloadIcon, TrashIcon } from './icons';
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

const cleanTitle = (t: string) => t.replace(/\s*[[(]\s*\d+\s*k?bps\s*[\])]/gi, '').replace(/_+/g, ' ').trim();
const looksLikeCode = (t: string) => !/\s/.test(t) && t.length >= 18; // names of downloaded files such as "AQNMxnnmKCyzu…"
const same = (a: string, b: string) => a.toLowerCase().replace(/\W+/g, '') === b.toLowerCase().replace(/\W+/g, '');
/** What a voice is called on its card: the reciter's name once, and the recording's title only when it adds something. */
export function voiceNames(v: Profile): { main: string; sub: string; unnamed: boolean } {
  const name = v.name.trim(), title = cleanTitle(v.title);
  if (name) return { main: name, sub: title && !same(title, name) && !looksLikeCode(title) ? title : '', unnamed: false };
  if (title && !looksLikeCode(title)) return { main: title, sub: '', unnamed: true };
  return { main: 'Unnamed reciter', sub: '', unnamed: true };
}
const ago = (t: number) => { const d = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 864e5); return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d < 7 ? `${d} days ago` : new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); };

/** Your voices: one tidy card per reciter voice (pitch picture, name, length, practice), with Rename, Export and Delete
 *  in a small menu, and a quick search once the list grows. */
export function VoicesSheet({ voices, sessions, current, onOpen, onAdd, onExport, onDelete, onRename, onClose }: { voices: Profile[]; sessions: Session[]; current: string | null; onOpen: (id: string) => void; onAdd: () => void; onExport: (p: Profile) => void; onDelete: (p: Profile) => void; onRename: (id: string, name: string) => void; onClose: () => void }) {
  const [menu, setMenu] = useState<string | null>(null); const [editing, setEditing] = useState<string | null>(null); const [q, setQ] = useState('');
  useEffect(() => {
    if (!menu) return;
    const down = (e: PointerEvent) => { if (!(e.target as Element).closest?.('.vmenu, .vmenu-btn')) setMenu(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setMenu(null); (document.querySelector(`[data-menu-for="${menu}"]`) as HTMLElement | null)?.focus(); } };
    addEventListener('pointerdown', down); addEventListener('keydown', esc, true);
    requestAnimationFrame(() => (document.querySelector('.vmenu [role=menuitem]') as HTMLElement | null)?.focus());
    return () => { removeEventListener('pointerdown', down); removeEventListener('keydown', esc, true); };
  }, [menu]);
  const shown = q ? voices.filter(v => `${v.name} ${v.title}`.toLowerCase().includes(q.trim().toLowerCase())) : voices;
  return <Sheet title="Your voices" onClose={onClose}>
    <p className="sheet-sub">{voices.length ? `${voices.length} reciter voice${voices.length === 1 ? '' : 's'}. Tap one to practise with it.` : 'No voices yet.'}</p>
    <button className="add-voice" onClick={onAdd} data-testid="add-voice"><span className="av-plus" aria-hidden>+</span><span><b>Add a voice</b><small>From an audio or video file</small></span></button>
    {voices.length > 5 && <input className="voice-search" type="search" placeholder="Find a voice" value={q} onChange={e => setQ(e.target.value)} aria-label="Find a voice" />}
    <ul className="voice-list">{shown.map(v => {
      const takes = sessions.filter(s => s.refId === v.id), last = takes.length ? Math.max(...takes.map(s => s.createdAt)) : 0;
      const { main, sub, unnamed } = voiceNames(v), now = v.id === current;
      return <li key={v.id} className={`vcard ${now ? 'current' : ''}`}>
        <button className="vl-main" onClick={() => onOpen(v.id)} title={v.title}>
          <span className="vthumb"><Sparkline a={v.analysis} w={76} h={36} /></span>
          <span className="vtext"><b>{main}</b>{sub && <small className="vsub">{sub}</small>}
            <span className="vmeta"><span>{clock(v.analysis.source.durationSec)}</span><span>{takes.length ? `${takes.length} practice${takes.length > 1 ? 's' : ''} · ${ago(last)}` : 'not practised yet'}</span>{now && <span className="vnow">open now</span>}</span></span>
        </button>
        <button className="vmenu-btn" data-menu-for={v.id} onClick={() => setMenu(m => (m === v.id ? null : v.id))} aria-haspopup="menu" aria-expanded={menu === v.id} aria-label={`More for ${main}`} title="Rename, export or delete"><DotsIcon /></button>
        {unnamed && editing !== v.id && <button className="vname-btn" onClick={() => setEditing(v.id)} data-testid="add-name">+ Add the reciter's name</button>}
        {menu === v.id && <div className="vmenu" role="menu" aria-label={main}>
          <button role="menuitem" onClick={() => { setMenu(null); setEditing(v.id); }}><PencilIcon /> {unnamed ? 'Add a name' : 'Rename'}</button>
          <button role="menuitem" onClick={() => { setMenu(null); onExport(v); }}><DownloadIcon /> Export <small>the analysis, as one file</small></button>
          <button role="menuitem" className="danger" onClick={() => { setMenu(null); onDelete(v); }}><TrashIcon /> Delete</button>
        </div>}
        {editing === v.id && <form className="vrename" onSubmit={e => { e.preventDefault(); const name = String(new FormData(e.currentTarget).get('name') ?? '').trim(); onRename(v.id, name); setEditing(null); }}>
          <input name="name" autoFocus defaultValue={v.name} placeholder="Reciter's name, e.g. Mishary Alafasy" aria-label="Reciter's name" onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setEditing(null); } }} />
          <button className="btn sm primary">Save</button><button type="button" className="btn sm ghost" onClick={() => setEditing(null)}>Cancel</button>
        </form>}
      </li>; })}
      {q && !shown.length && <li className="vempty">No voice matches “{q}”.</li>}
    </ul>
    <div className="sheet-notes"><LibraryNote /><p className="fine">Export saves a voice's analysis (not the audio) as one file you can open in another browser.</p></div>
  </Sheet>;
}

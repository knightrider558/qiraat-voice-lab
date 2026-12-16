// Local persistence. IndexedDB holds profiles (analyses), original audio blobs and training sessions; when the app is
// served by its local server (npm start) every change is also mirrored to the library folder on this computer
// (src/store/disk.ts), and on start anything the browser is missing is restored from there. Nothing leaves the device.
import type { Analysis, Comparison } from '../dsp/types';
import type { CoachResult } from '../dsp/coach';
import { disk } from './disk';
import { toJSONSafe, fromJSONSafe } from '../dsp/serialize';

export interface Profile {
  id: string; kind: 'reference' | 'user';
  name: string; title: string; category: string; notes: string;
  maqamLabel: string; transcript: string; transcriptMap: Record<number, number>; sectionNames: Record<number, string>;
  createdAt: number; audioId: string | null; audioMime: string | null; analysis: Analysis;
  /** passages the learner marked as difficult (reference time, seconds) */
  bookmarks?: { t0: number; t1: number }[];
}

export interface Session {
  id: string; createdAt: number; refId: string; userId: string; refName: string; refTitle: string;
  section: { start: number; end: number } | null; comparison: Comparison; coach: CoachResult; source: 'live' | 'studio';
  /** reference phrases the learner left out because the alignment looked wrong */
  excluded?: number[];
  /** The learner stopped before the end of the chosen passage: only the part up to `at` (reference seconds) was compared. */
  stoppedEarly?: { at: number; end: number };
}

const DB_NAME = 'qiraat-voice-lab', VERSION = 1;
let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    if (!('indexedDB' in globalThis)) return rej(new Error('IndexedDB unavailable'));
    const r = indexedDB.open(DB_NAME, VERSION);
    r.onupgradeneeded = () => { const d = r.result; for (const s of ['profiles', 'blobs', 'sessions']) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id' }); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return dbp;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return open().then(db => new Promise<T>((res, rej) => {
    const t = db.transaction(store, mode); const s = t.objectStore(store); const req = fn(s); let val: T;
    if (req) req.onsuccess = () => { val = req.result; };
    t.oncomplete = () => res(val);
    const fail = () => rej(t.error ?? new Error('this browser refused to save it (storage may be full, or turned off as in some private windows)'));
    t.onerror = fail; t.onabort = fail;
  }));
}

/** The browser's own store (IndexedDB). */
const local = {
  all: <T>(store: 'profiles' | 'sessions') => tx<T[]>(store, 'readonly', s => s.getAll() as IDBRequest<T[]>),
  get: <T>(store: string, id: string) => tx<T>(store, 'readonly', s => s.get(id) as IDBRequest<T>),
  put: (store: string, value: object) => tx<IDBValidKey>(store, 'readwrite', s => s.put(value)),
  del: (store: string, id: string) => tx<undefined>(store, 'readwrite', s => s.delete(id) as IDBRequest<undefined>),
  clear: async () => { for (const s of ['profiles', 'blobs', 'sessions']) await tx(s, 'readwrite', st => st.clear()); },
  // Safari Private Browsing (and other ephemeral WebKit sessions) refuse Blobs in IndexedDB with a null error: keep the bytes instead
  putBlob: async (id: string, blob: Blob) => {
    try { return await tx('blobs', 'readwrite', s => s.put({ id, blob })); }
    catch { const bytes = await blob.arrayBuffer(); return tx('blobs', 'readwrite', s => s.put({ id, bytes, type: blob.type })); }
  },
  getBlob: async (id: string): Promise<Blob | null> => {
    const r = await tx<{ blob?: Blob; bytes?: ArrayBuffer; type?: string } | undefined>('blobs', 'readonly', s => s.get(id) as any);
    return r?.blob ?? (r?.bytes ? new Blob([r.bytes], { type: r.type || '' }) : null);
  },
};

// ---------------------------------------------------------------- library folder mirror
let onDiskAudio = new Set<string>();
const PENDING = 'qvl.library.pendingDeletes'; // deletions made while the folder could not be reached
const pending = (): string[] => { try { return JSON.parse(localStorage.getItem(PENDING) || '[]'); } catch { return []; } };
const setPending = (v: string[]) => { try { localStorage.setItem(PENDING, JSON.stringify(v)); } catch { /* storage unavailable */ } };
const stamp = (t: number) => { const d = new Date(t), z = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}.${z(d.getMinutes())}`; };
const audioName = (p: Profile) => (p.kind === 'user' ? `${stamp(p.createdAt)} ${p.title}` : [p.name, p.title].filter(Boolean).join(' - '));
const extOf = (b: Blob) => { const m = /\.([A-Za-z0-9]{1,5})$/.exec((b as File).name || ''); return m ? m[1].toLowerCase() : ''; };
const quietly = (p: Promise<unknown>) => { void p.catch(e => console.warn('Library folder:', e)); };

async function mirrorPut(store: string, value: any) {
  if (!disk.available) return;
  if (store === 'profiles') {
    const p = value as Profile;
    await disk.putDoc('profiles', p.id, toJSONSafe(p, { dropSpectrogram: true })); // the spectrogram is recomputed by Re-analyse
    if (p.audioId && !onDiskAudio.has(p.audioId)) {
      const b = await local.getBlob(p.audioId);
      if (b) { await disk.putAudio(p.audioId, b, audioName(p), p.kind === 'user' ? 'take' : 'reference', extOf(b)); onDiskAudio.add(p.audioId); }
    }
  } else if (store === 'sessions') await disk.putDoc('sessions', value.id, toJSONSafe(value));
}
async function mirrorDel(store: string, id: string) {
  if (store !== 'profiles' && store !== 'sessions' && store !== 'blobs') return;
  const key = `${store}:${id}`;
  if (!disk.available) { setPending([...pending(), key]); return; }
  try { if (store === 'blobs') { await disk.delAudio(id); onDiskAudio.delete(id); } else await disk.delDoc(store, id); }
  catch { setPending([...pending(), key]); }
}

/**
 * Bring the browser and the library folder in step (once, on start): apply deletions made while the folder was out of
 * reach, restore into the browser whatever only the folder has (audio is fetched when first needed), and copy to the
 * folder, in the background, whatever only the browser has. Returns null when there is no folder to use.
 */
export async function syncLibrary(): Promise<{ restored: number; dir: string } | null> {
  const lib = await disk.list(); if (!lib) return null;
  onDiskAudio = new Set(lib.audio);
  const gone = new Set(pending());
  for (const key of gone) {
    const i = key.indexOf(':'), store = key.slice(0, i), id = key.slice(i + 1);
    try { if (store === 'blobs') { await disk.delAudio(id); onDiskAudio.delete(id); } else if (store === 'profiles' || store === 'sessions') await disk.delDoc(store, id); } catch { /* retried next start */ }
  }
  setPending([]);
  const [lp, ls] = await Promise.all([local.all<Profile>('profiles'), local.all<Session>('sessions')]);
  const haveP = new Set(lp.map(p => p.id)), haveS = new Set(ls.map(s => s.id));
  let restored = 0;
  for (const raw of lib.profiles as { id?: string }[]) {
    if (!raw?.id || haveP.has(raw.id) || gone.has(`profiles:${raw.id}`)) continue;
    try { const p = fromJSONSafe<Profile>(raw); if (p.analysis?.frames?.f0 instanceof Float32Array) { await local.put('profiles', p); restored++; } } catch { /* skip a damaged file */ }
  }
  for (const raw of lib.sessions as { id?: string }[]) {
    if (!raw?.id || haveS.has(raw.id) || gone.has(`sessions:${raw.id}`)) continue;
    try { const s = fromJSONSafe<Session>(raw); if (s.comparison?.path?.ref instanceof Float32Array) { await local.put('sessions', s); restored++; } } catch { /* skip a damaged file */ }
  }
  const onDiskP = new Set((lib.profiles as { id?: string }[]).map(p => p?.id)), onDiskS = new Set((lib.sessions as { id?: string }[]).map(s => s?.id));
  quietly((async () => {
    for (const p of lp) if (!onDiskP.has(p.id) || (p.audioId && !onDiskAudio.has(p.audioId))) await mirrorPut('profiles', p);
    for (const s of ls) if (!onDiskS.has(s.id)) await mirrorPut('sessions', s);
  })());
  return { restored, dir: lib.dir };
}

/** Storage used by the app: the browser's store, mirrored to the library folder when there is one. */
export const db = {
  all: local.all,
  get: local.get,
  put: async (store: string, value: object) => { const k = await local.put(store, value); quietly(mirrorPut(store, value)); return k; },
  del: async (store: string, id: string) => { await local.del(store, id); quietly(mirrorDel(store, id)); },
  /** Delete everything, here and in the library folder. */
  clear: async () => {
    const [ps, ss] = await Promise.all([local.all<Profile>('profiles'), local.all<Session>('sessions')]);
    await local.clear();
    for (const s of ss) await mirrorDel('sessions', s.id);
    for (const p of ps) { await mirrorDel('profiles', p.id); if (p.audioId) await mirrorDel('blobs', p.audioId); }
  },
  putBlob: local.putBlob, // copied to the folder, with a readable name, when the profile using it is saved
  getBlob: async (id: string): Promise<Blob | null> => {
    const b = await local.getBlob(id); if (b || !disk.available) return b;
    try { const r = await disk.getAudio(id); await local.putBlob(id, r); return r; } catch { return null; }
  },
};

export const uid = () => (crypto as any).randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

export function newProfile(analysis: Analysis, kind: Profile['kind'], meta: Partial<Profile>): Profile {
  return { id: uid(), kind, name: '', title: analysis.source.fileName.replace(/\.[^.]+$/, ''), category: kind === 'reference' ? 'Uncategorised' : 'My recordings', notes: '', maqamLabel: '', transcript: '', transcriptMap: {}, sectionNames: {}, createdAt: Date.now(), audioId: null, audioMime: null, analysis, ...meta };
}

// ---------------------------------------------------------------- settings
export interface Settings {
  fminHz: number; fmaxHz: number; a4Hz: number; yinThreshold: number; maxAperiodicity: number; minPauseMs: number;
  liveFeedback: boolean; deviationCents: number; showDeviation: boolean; spectroMaxHz: number; compareMode: 'relative' | 'absolute';
}
export const DEFAULT_SETTINGS: Settings = { fminHz: 60, fmaxHz: 900, a4Hz: 440, yinThreshold: 0.15, maxAperiodicity: 0.35, minPauseMs: 220, liveFeedback: true, deviationCents: 120, showDeviation: true, spectroMaxHz: 4000, compareMode: 'relative' };
const KEY = 'qvl.settings.v1';
export function loadSettings(): Settings { try { return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { ...DEFAULT_SETTINGS }; } }
export function saveSettings(s: Settings) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage unavailable */ } }

// The library folder on this computer (served by the local app server, `npm start`). It keeps a copy of everything
// the app stores in the browser: recitation audio, your takes, analyses and sessions, as ordinary files. When the
// page was not served by that server (opened as a file, or from another web server) there is no folder and the app
// keeps using the browser's storage only.

export interface DiskStatus { state: 'off' | 'connecting' | 'on' | 'error'; dir: string | null; error?: string; }
export interface DiskListing { dir: string; profiles: unknown[]; sessions: unknown[]; audio: string[]; }

const marked = typeof document !== 'undefined' && !!document.querySelector('meta[name="qvl-library"]') && /^https?:$/.test(location.protocol);
let status: DiskStatus = { state: marked ? 'connecting' : 'off', dir: null };
const listeners = new Set<(s: DiskStatus) => void>();
const setStatus = (s: DiskStatus) => { status = s; listeners.forEach(f => f(s)); };
export const diskStatus = () => status;
export const onDiskStatus = (f: (s: DiskStatus) => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

async function call(method: string, p: string, body?: BodyInit, type?: string): Promise<Response> {
  const r = await fetch(`./api/library${p}`, { method, body, headers: type ? { 'content-type': type } : undefined, cache: 'no-store' });
  if (!r.ok) throw new Error((await r.text().catch(() => '')) || `${r.status} ${r.statusText}`);
  return r;
}
// a lost connection (fetch throws TypeError) puts the folder out of use until the next start; a refused write does not
const fail = (e: unknown) => { if (e instanceof TypeError) setStatus({ state: 'error', dir: status.dir, error: 'the app server is not running' }); throw e; };

export const disk = {
  /** True when the library folder can be used (or is being connected to). */
  get available() { return status.state === 'on' || status.state === 'connecting'; },
  async list(): Promise<DiskListing | null> {
    if (!marked) return null;
    try { const j = (await (await call('GET', '')).json()) as DiskListing; setStatus({ state: 'on', dir: j.dir }); return j; }
    catch (e) { setStatus({ state: 'error', dir: null, error: (e as Error)?.message || String(e) }); return null; }
  },
  putDoc: (kind: 'profiles' | 'sessions', id: string, value: unknown) => call('PUT', `/${kind}/${encodeURIComponent(id)}`, JSON.stringify(value), 'application/json').catch(fail),
  delDoc: (kind: 'profiles' | 'sessions', id: string) => call('DELETE', `/${kind}/${encodeURIComponent(id)}`).catch(fail),
  putAudio: (id: string, blob: Blob, name: string, kind: 'reference' | 'take', ext = '') =>
    call('PUT', `/audio/${encodeURIComponent(id)}?name=${encodeURIComponent(name)}&kind=${kind}&ext=${encodeURIComponent(ext)}`, blob, blob.type || 'application/octet-stream').catch(fail),
  getAudio: async (id: string) => (await call('GET', `/audio/${encodeURIComponent(id)}`)).blob(),
  delAudio: (id: string) => call('DELETE', `/audio/${encodeURIComponent(id)}`).catch(fail),
};

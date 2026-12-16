// Local server for Qiraat Voice Lab: serves dist/; at /api/media uses yt-dlp to download the audio track of a
// page link (YouTube, etc.) for the app to analyse; at /api/library keeps a copy of everything the app stores
// (recitations, your takes, analyses and sessions) as ordinary files in a folder on this computer, so nothing is
// lost if the browser's storage is cleared, and the app can reload it all on start.
// Listens on 127.0.0.1 only and answers /api/ requests from its own pages only. No dependencies.
//   npm start (node server/serve.mjs)   → http://localhost:8080
//   PORT=…  to change the port · YTDLP=/path/to/yt-dlp to override · QVL_LIBRARY=/path/to/folder for the library
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import dns from 'node:dns/promises'; import net from 'node:net';
import { isPrivateAddress } from './guard.mjs';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const PORT = +(process.env.PORT || 8080);
const YTDLP = process.env.YTDLP || 'yt-dlp';
const TIMEOUT_MS = 10 * 60 * 1000;
const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const ORIGINS = new Set([...HOSTS].map(h => `http://${h}`));
const HOME = os.homedir();
const LIBRARY = path.resolve(process.env.QVL_LIBRARY || path.join(HOME, fs.existsSync(path.join(HOME, 'Documents')) ? 'Documents' : '', 'Qiraat Voice Lab'));
const DATA = path.join(LIBRARY, 'data');
const FOLDERS = { reference: 'Recitations', take: 'My takes' };
const ID = /^[A-Za-z0-9_-]{1,100}$/;
const AUDIO_EXT = { 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg', 'audio/opus': 'opus', 'audio/webm': 'webm', 'audio/flac': 'flac', 'audio/x-flac': 'flac', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/x-m4v': 'm4v' };
const MAX_JSON = 100 * 1024 * 1024, MAX_AUDIO = 1024 * 1024 * 1024;
const STATIC_TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml' };
const MEDIA_TYPES = { m4a: 'audio/mp4', mp4: 'video/mp4', webm: 'audio/webm', weba: 'audio/webm', opus: 'audio/ogg', ogg: 'audio/ogg', mp3: 'audio/mpeg', aac: 'audio/aac', wav: 'audio/wav', flac: 'audio/flac' };
// Prefer AAC (decodes in every browser, Safari included), then any audio-only stream, then the smallest muxed file.
const FORMAT = 'bestaudio[ext=m4a]/bestaudio[acodec^=mp4a]/bestaudio/best';

function fail(res, status, message) {
  if (res.headersSent) return res.destroy();
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'x-qvl-helper': '1', 'cache-control': 'no-store' });
  res.end(message);
}

/** Turns yt-dlp's stderr into one sentence for the person using the app. */
function explain(stderr) {
  const line = stderr.split('\n').map(l => l.trim()).filter(l => l.startsWith('ERROR:')).pop() || stderr.trim().split('\n').pop() || '';
  const msg = line.replace(/^ERROR:\s*/, '').replace(/^\[[^\]]+\]\s*[\w-]+:\s*/, '');
  if (/Unsupported URL/i.test(msg)) return 'No audio or video was found at that link.';
  if (/Private video|members-only|Sign in to confirm your age/i.test(msg)) return `This video can't be fetched without signing in (${msg}).`;
  if (/not a bot/i.test(msg)) return 'YouTube is asking this computer to prove it is not a bot. Try again later, or update yt-dlp (brew upgrade yt-dlp).';
  return msg ? `The link could not be fetched: ${msg}` : 'The link could not be fetched.';
}

let downloads = 0; const MAX_DOWNLOADS = 2;

async function media(req, res, target) {
  let url;
  if ((target || '').length > 2048) return fail(res, 414, 'That link is too long.');
  try { url = new URL(target || ''); } catch { return fail(res, 400, 'That does not look like a web address.'); }
  if (!/^https?:$/.test(url.protocol)) return fail(res, 400, 'Only http(s) links can be fetched.');
  if (url.username || url.password) return fail(res, 400, 'Links containing a user name or password are not fetched.');
  // this helper downloads from the public web only: never from this computer or the local network
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true }).catch(() => null);
  if (!addrs || !addrs.length) return fail(res, 502, 'That site could not be found. Check the link and your internet connection.');
  if (/^localhost$|\.local$|\.internal$/i.test(host) || addrs.some(a => isPrivateAddress(a.address))) return fail(res, 400, 'Links to this computer or to your local network are not fetched.');
  if (downloads >= MAX_DOWNLOADS) return fail(res, 429, 'Another download is still running. Wait for it to finish, then try again.');
  downloads++; res.on('close', () => { downloads--; });

  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'qvl-'));
  const cleanup = () => fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  const args = ['--no-playlist', '--playlist-items', '1', '--no-progress', '--no-warnings', '--no-mtime', '--max-filesize', '500M',
    '-f', FORMAT, '-o', path.join(dir, 'media.%(ext)s'), '--print', 'after_move:%(.{title,ext,filepath})j', '--', url.href];
  const child = spawn(YTDLP, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { err += d; });
  const timer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS);
  // stop the download if the page goes away or the person cancels
  res.on('close', () => { if (!res.writableFinished) child.kill('SIGKILL'); });

  const code = await new Promise(resolve => {
    child.on('error', e => resolve(e.code === 'ENOENT' ? 'missing' : 'error'));
    child.on('close', c => resolve(c));
  });
  clearTimeout(timer);
  if (res.destroyed) return cleanup();
  if (code === 'missing') { await cleanup(); return fail(res, 501, 'yt-dlp is not installed on this computer. Install it (macOS: brew install yt-dlp), then restart the app with npm start.'); }
  if (code !== 0) { await cleanup(); console.error(`yt-dlp failed for ${url.href}\n${err.trim()}`); return fail(res, 502, explain(err)); }

  let info;
  try { info = JSON.parse(out.trim().split('\n').pop()); } catch { info = {}; }
  const file = info.filepath && path.resolve(info.filepath).startsWith(dir + path.sep) ? info.filepath : null;
  const stat = file && await fsp.stat(file).catch(() => null);
  if (!stat) { await cleanup(); return fail(res, 502, 'yt-dlp finished but produced no audio file.'); }
  const ext = String(info.ext || path.extname(file).slice(1)).toLowerCase();
  res.writeHead(200, {
    'content-type': MEDIA_TYPES[ext] || 'application/octet-stream', 'content-length': stat.size, 'cache-control': 'no-store',
    'x-qvl-helper': '1', 'x-qvl-ext': ext, 'x-qvl-title': encodeURIComponent(String(info.title || 'recording').slice(0, 200)),
  });
  const stream = fs.createReadStream(file);
  stream.pipe(res);
  stream.on('close', cleanup);
  console.log(`fetched ${url.href} → ${(stat.size / 1048576).toFixed(1)} MB ${ext} "${info.title || ''}"`);
}

// ------------------------------------------------------------------ library folder
const README = `Qiraat Voice Lab library\n\nRecitations/  the recitations you imported (audio)\nMy takes/     your recorded practice takes (WAV)\ndata/         analyses and practice sessions (JSON) the app reloads on start\n\nThe app (npm start) keeps this folder in step with what it stores in the browser. Deleting a voice or take in the app deletes it here too.\n`;
// checked on every request (cheap), so the folders come back if the library is moved or deleted while the server runs
const ensureLibrary = async () => {
  for (const d of [path.join(DATA, 'profiles'), path.join(DATA, 'sessions'), path.join(DATA, 'audio'), path.join(LIBRARY, FOLDERS.reference), path.join(LIBRARY, FOLDERS.take)]) await fsp.mkdir(d, { recursive: true });
  await fsp.writeFile(path.join(LIBRARY, 'README.txt'), README, { flag: 'wx' }).catch(() => {});
};
const inLibrary = f => { const r = path.resolve(f); return r.startsWith(LIBRARY + path.sep) ? r : null; };
const safeName = s => String(s || '').replace(/[\/\\:*?"<>|\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90) || 'recording';
const json = (res, status, value) => { const b = Buffer.from(JSON.stringify(value)); res.writeHead(status, { 'content-type': 'application/json', 'content-length': b.length, 'cache-control': 'no-store', 'x-qvl-helper': '1' }); res.end(b); };

/** Write the request body to `file` atomically (temp file, then rename), up to `limit` bytes. */
function receive(req, file, limit) {
  const tmp = `${file}.${process.pid}-${Date.now()}.part`;
  return new Promise((resolve, reject) => {
    let n = 0; const ws = fs.createWriteStream(tmp);
    const bail = e => { ws.destroy(); fsp.rm(tmp, { force: true }).finally(() => reject(e)); };
    req.on('data', c => { n += c.length; if (n > limit) { req.unpipe(ws); req.resume(); bail(Object.assign(new Error('Too large.'), { status: 413 })); } });
    req.on('error', bail); ws.on('error', bail);
    ws.on('finish', () => { if (n <= limit) fsp.rename(tmp, file).then(() => resolve(n), bail); });
    req.pipe(ws);
  });
}

async function readDocs(dir) {
  const out = [];
  for (const f of (await fsp.readdir(dir).catch(() => [])).filter(f => f.endsWith('.json'))) {
    try { out.push(JSON.parse(await fsp.readFile(path.join(dir, f), 'utf8'))); } catch { console.warn(`library: skipped unreadable ${path.join(dir, f)}`); }
  }
  return out;
}

async function library(req, res, parts, params) {
  await ensureLibrary();
  const [kind, id] = parts;
  if (!kind) {
    if (req.method !== 'GET') return fail(res, 405, 'Use GET.');
    const [profiles, sessions, audio] = await Promise.all([readDocs(path.join(DATA, 'profiles')), readDocs(path.join(DATA, 'sessions')), fsp.readdir(path.join(DATA, 'audio')).catch(() => [])]);
    return json(res, 200, { dir: LIBRARY, profiles, sessions, audio: audio.filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)) });
  }
  if (!['profiles', 'sessions', 'audio'].includes(kind) || !ID.test(id || '') || parts.length > 2) return fail(res, 404, 'Unknown library path.');

  if (kind === 'audio') {
    const metaFile = path.join(DATA, 'audio', `${id}.json`);
    const meta = await fsp.readFile(metaFile, 'utf8').then(JSON.parse).catch(() => null);
    const file = meta && inLibrary(path.join(LIBRARY, meta.file));
    if (req.method === 'GET') {
      const st = file && await fsp.stat(file).catch(() => null);
      if (!st) return fail(res, 404, 'No such recording in the library.');
      res.writeHead(200, { 'content-type': meta.mime || 'application/octet-stream', 'content-length': st.size, 'cache-control': 'no-store', 'x-qvl-helper': '1' });
      return void fs.createReadStream(file).pipe(res);
    }
    if (req.method === 'PUT') {
      if (file && await fsp.stat(file).catch(() => null)) { req.resume(); return json(res, 200, { file: meta.file, existed: true }); }
      const mime = String(req.headers['content-type'] || 'application/octet-stream').split(';')[0].trim().toLowerCase();
      const folder = FOLDERS[params.get('kind')] || FOLDERS.reference;
      const ext = /^[a-z0-9]{1,5}$/.test(params.get('ext') || '') ? params.get('ext') : AUDIO_EXT[mime] || 'audio'; // the imported file's own extension when known
      const rel = path.join(folder, `${safeName(params.get('name'))} [${id.slice(-8)}].${ext}`);
      const bytes = await receive(req, path.join(LIBRARY, rel), MAX_AUDIO);
      await fsp.writeFile(metaFile, JSON.stringify({ file: rel, mime, name: params.get('name') || '', savedAt: new Date().toISOString() }));
      console.log(`library: saved ${rel} (${(bytes / 1048576).toFixed(1)} MB)`);
      return json(res, 201, { file: rel });
    }
    if (req.method === 'DELETE') {
      if (file) await fsp.rm(file, { force: true });
      await fsp.rm(metaFile, { force: true });
      return json(res, 200, { deleted: !!meta });
    }
    return fail(res, 405, 'Use GET, PUT or DELETE.');
  }

  const docFile = path.join(DATA, kind, `${id}.json`);
  if (req.method === 'GET') { const st = await fsp.stat(docFile).catch(() => null); if (!st) return fail(res, 404, 'Not in the library.'); res.writeHead(200, { 'content-type': 'application/json', 'content-length': st.size, 'cache-control': 'no-store' }); return void fs.createReadStream(docFile).pipe(res); }
  if (req.method === 'PUT') {
    const tmp = `${docFile}.check`; await receive(req, tmp, MAX_JSON);
    try { JSON.parse(await fsp.readFile(tmp, 'utf8')); } catch { await fsp.rm(tmp, { force: true }); return fail(res, 400, 'That is not valid JSON.'); }
    await fsp.rename(tmp, docFile); return json(res, 200, { saved: true });
  }
  if (req.method === 'DELETE') { await fsp.rm(docFile, { force: true }); return json(res, 200, { deleted: true }); }
  return fail(res, 405, 'Use GET, PUT or DELETE.');
}

function serveStatic(req, res, pathname) {
  if (pathname === '/') pathname = '/index.html';
  if (pathname === '/index.html') {
    return void fsp.readFile(path.join(ROOT, 'index.html'), 'utf8').then(h => {
      const b = Buffer.from(h.replace(/<head>/i, '<head><meta name="qvl-library" content="1">'));
      res.writeHead(200, { 'content-type': STATIC_TYPES['.html'], 'content-length': b.length, 'cache-control': 'no-cache' }); res.end(req.method === 'HEAD' ? undefined : b);
    }, () => { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('Not found: run npm run build first.'); });
  }
  const file = path.join(ROOT, path.normalize(pathname));
  if (!file.startsWith(ROOT + path.sep)) { res.writeHead(403); return res.end(); }
  fs.stat(file, (e, st) => {
    if (e || !st.isFile()) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, { 'content-type': STATIC_TYPES[path.extname(file)] || 'application/octet-stream', 'content-length': st.size, 'cache-control': 'no-cache' });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  // refuse DNS-rebinding hosts
  if (!HOSTS.has(req.headers.host || '')) { res.writeHead(421); return res.end(); }
  let u; try { u = new URL(req.url, `http://${req.headers.host}`); } catch { res.writeHead(400); return res.end(); }
  if (u.pathname.startsWith('/api/')) {
    // only the app's own pages (or a link typed into the address bar) may make this computer download things
    const origin = req.headers.origin, site = req.headers['sec-fetch-site'];
    if ((origin && !ORIGINS.has(origin)) || (site && site !== 'same-origin' && site !== 'none')) return fail(res, 403, 'Requests from other sites are not allowed.');
    if (u.pathname === '/api/library' || u.pathname.startsWith('/api/library/')) {
      // writes must come from the app's own page (browsers always send Origin with PUT / DELETE)
      if (req.method !== 'GET' && !ORIGINS.has(origin || '')) return fail(res, 403, 'Requests from other sites are not allowed.');
      const parts = u.pathname.slice('/api/library'.length).split('/').filter(Boolean);
      return void library(req, res, parts, u.searchParams).catch(e => { console.error('library:', e); fail(res, e.status || 500, e.status ? e.message : `The library folder could not be used (${e?.message || e}).`); });
    }
    if (req.method !== 'GET') return fail(res, 405, 'Use GET.');
    if (u.pathname === '/api/media') return void media(req, res, u.searchParams.get('url')).catch(e => fail(res, 500, `The fetch helper failed (${e?.message || e}).`));
    return fail(res, 404, 'Unknown API path.');
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  let pathname; try { pathname = decodeURIComponent(u.pathname); } catch { res.writeHead(400); return res.end(); }
  serveStatic(req, res, pathname);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Qiraat Voice Lab → http://localhost:${PORT}`);
  console.log(`Library folder → ${LIBRARY} (recitations, your takes, analyses and sessions are kept here too)`);
  const v = spawn(YTDLP, ['--version'], { stdio: ['ignore', 'pipe', 'ignore'] }); let s = '';
  v.stdout.on('data', d => { s += d; });
  v.on('error', () => console.log('yt-dlp not found: YouTube and other page links will not work until it is installed (macOS: brew install yt-dlp).'));
  v.on('close', c => { if (c === 0) console.log(`yt-dlp ${s.trim()} ready for YouTube and other page links`); });
});

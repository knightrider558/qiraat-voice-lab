// Audio I/O: decoding files (audio or video containers), WAV encoding,
// worker plumbing and the live microphone session.
import { DEFAULT_CONFIG, Analysis, AnalysisConfig, SourceInfo, Comparison } from '../dsp/types';
import type { CoachResult } from '../dsp/coach';
import type { CompareOptions } from '../dsp/compare';
import type { RefTrack, LiveFrame, AlignedPoint, Feedback } from '../dsp/live';
import { ANALYSIS_WORKER_SRC, LIVE_WORKER_SRC } from 'virtual:workers';
import { checkMediaFile, checkDecoded } from './checks';

const workerUrl = (src: string) => URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
let analysisUrl: string | null = null, liveUrl: string | null = null;

const OAC: typeof OfflineAudioContext = (globalThis as any).OfflineAudioContext || (globalThis as any).webkitOfflineAudioContext;

export class UnsupportedMediaError extends Error {}

/** Decodes any browser-decodable audio/video file locally, mixed to mono at the analysis rate. */
export async function decodeToMono(data: ArrayBuffer, sampleRate = DEFAULT_CONFIG.sampleRate): Promise<{ samples: Float32Array; channels: number; duration: number }> {
  if (!OAC) throw new UnsupportedMediaError('This browser has no Web Audio decoding support.');
  const ctx = new OAC(1, 1, sampleRate);
  let buf: AudioBuffer;
  try {
    buf = await new Promise<AudioBuffer>((res, rej) => { const p = ctx.decodeAudioData(data, res, rej); if (p && (p as any).then) (p as Promise<AudioBuffer>).then(res, rej); });
  } catch {
    throw new UnsupportedMediaError('The browser could not decode an audio track from this file. Try MP3, WAV, M4A/AAC, or an MP4/WebM video with an AAC/Opus audio track.');
  }
  const n = buf.length, ch = buf.numberOfChannels; const out = new Float32Array(n);
  for (let c = 0; c < ch; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) out[i] += d[i] / ch; }
  return { samples: out, channels: ch, duration: buf.duration };
}

export function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const n = samples.length; const buf = new ArrayBuffer(44 + n * 2); const v = new DataView(buf);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) { const s = Math.max(-1, Math.min(1, samples[i])); v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
  return new Blob([buf], { type: 'audio/wav' });
}

export interface Job<T> { promise: Promise<T>; cancel: () => void; }
type ProgressCb = (stage: string, fraction: number) => void;

function runWorker<T>(msg: any, transfer: Transferable[], onProgress?: ProgressCb): Job<T> {
  analysisUrl ??= workerUrl(ANALYSIS_WORKER_SRC);
  const w = new Worker(analysisUrl); let rejectFn: (e: Error) => void = () => {};
  const promise = new Promise<T>((resolve, reject) => {
    rejectFn = reject;
    w.onmessage = e => {
      const d = e.data;
      if (d.type === 'progress') onProgress?.(d.stage, d.fraction);
      else if (d.type === 'done') { w.terminate(); resolve(d); }
      else if (d.type === 'error') { w.terminate(); reject(new Error(d.message)); }
    };
    w.onerror = e => { w.terminate(); reject(new Error(e.message || 'Worker failed')); };
    w.postMessage(msg, transfer);
  });
  return { promise, cancel: () => { w.terminate(); rejectFn(new DOMException('Cancelled', 'AbortError') as any); } };
}

export function analyzeInWorker(samples: Float32Array, source: SourceInfo, config: AnalysisConfig, onProgress?: ProgressCb): Job<Analysis> {
  const j = runWorker<{ analysis: Analysis }>({ type: 'analyze', samples, source, config }, [samples.buffer], onProgress);
  return { promise: j.promise.then(d => d.analysis), cancel: j.cancel };
}

export function compareInWorker(ref: Analysis, user: Analysis, options: CompareOptions, onProgress?: ProgressCb): Job<{ comparison: Comparison; coach: CoachResult }> {
  return runWorker({ type: 'compare', ref, user, options }, [], onProgress);
}

const isVideo = (f: File) => f.type.startsWith('video/') || /\.(mp4|webm|mov|mkv|m4v)$/i.test(f.name);

export { IMPORT_LIMITS, checkMediaFile, checkDecoded } from './checks';

/** Full import pipeline for a local file: decode → analyse in a worker. */
export function importFile(file: File, config: AnalysisConfig, onProgress?: ProgressCb): Job<Analysis> {
  let inner: Job<Analysis> | null = null; let cancelled = false;
  const promise = (async () => {
    const bad = checkMediaFile(file); if (bad) throw new UnsupportedMediaError(bad);
    onProgress?.(isVideo(file) ? 'Extracting audio track from video' : 'Decoding audio', 0);
    const buf = await file.arrayBuffer(); if (cancelled) throw new DOMException('Cancelled', 'AbortError');
    const d = await decodeToMono(buf, config.sampleRate); if (cancelled) throw new DOMException('Cancelled', 'AbortError');
    const off = checkDecoded(d.samples, d.duration); if (off) throw new UnsupportedMediaError(off);
    const source: SourceInfo = { fileName: file.name, mimeType: file.type || 'unknown', sizeBytes: file.size, durationSec: d.duration, channels: d.channels, analysisSampleRate: config.sampleRate, isVideo: isVideo(file) };
    inner = analyzeInWorker(d.samples, source, config, onProgress);
    return inner.promise;
  })();
  return { promise, cancel: () => { cancelled = true; inner?.cancel(); } };
}

// ------------------------------------------------------------------ live
const WORKLET_SRC = `
class QvlTap extends AudioWorkletProcessor {
  constructor() { super(); this.out = null; this.buf = new Float32Array(2048); this.n = 0;
    this.port.onmessage = (e) => { if (e.data && e.data.port) this.out = e.data.port; }; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch && this.out) {
      this.buf.set(ch, this.n); this.n += ch.length;
      if (this.n + 128 > this.buf.length) { const c = this.buf.slice(0, this.n); this.out.postMessage(c, [c.buffer]); this.n = 0; }
    }
    return true;
  }
}
registerProcessor('qvl-tap', QvlTap);`;

export interface LiveUpdate { frames: LiveFrame[]; points: AlignedPoint[]; feedback: Feedback | null; wave: Float32Array | null; peak: number; position: number | null; userMedianHz: number; noiseFloorDb: number; }

export class MicPermissionError extends Error {}

export class LiveSession {
  private ctx: AudioContext | null = null; private stream: MediaStream | null = null; private node: AudioNode | null = null;
  private worker: Worker | null = null; sampleRate = 48000; startedAt = 0; private onVisible: (() => void) | null = null;
  /** `onEvent`: the microphone went away (unplugged, taken by another app), the audio was interrupted, or it came back. */
  constructor(private onUpdate: (u: LiveUpdate) => void, private onEvent?: (e: 'disconnected' | 'interrupted' | 'resumed') => void) {}

  async start(ref: RefTrack | null, opts: { thresholdCents: number; fmin: number; fmax: number; echoCancellation?: boolean }) {
    if (!navigator.mediaDevices?.getUserMedia) throw new MicPermissionError('Microphone access is not available. The page must be opened from https:// or localhost, or as a local file in a supported browser.');
    try {
      // Disable voice processing: echo cancellation / noise suppression / AGC distort pitch and dynamics.
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: !!opts.echoCancellation, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
    } catch (e: any) {
      throw new MicPermissionError(e?.name === 'NotAllowedError' ? 'Microphone permission was denied. Allow microphone access for this page in your browser settings and try again.' : e?.name === 'NotFoundError' ? 'No microphone was found.' : `Could not open the microphone (${e?.message || e}).`);
    }
    for (const t of this.stream.getAudioTracks()) { t.onended = () => this.onEvent?.('disconnected'); t.onmute = () => this.onEvent?.('interrupted'); t.onunmute = () => this.onEvent?.('resumed'); }
    const AC: typeof AudioContext = (window as any).AudioContext || (window as any).webkitAudioContext;
    this.ctx = new AC(); await this.ctx.resume(); this.sampleRate = this.ctx.sampleRate;
    // Safari and mobile browsers suspend (or "interrupt") audio for calls, other apps or a locked screen: say so, and resume when possible
    const ctx = this.ctx;
    ctx.onstatechange = () => { const st = ctx.state as string; if (st === 'suspended' || st === 'interrupted') { this.onEvent?.('interrupted'); void ctx.resume().catch(() => {}); } else if (st === 'running') this.onEvent?.('resumed'); };
    this.onVisible = () => { if (document.visibilityState === 'visible' && ctx.state !== 'running' && ctx.state !== 'closed') void ctx.resume().catch(() => {}); };
    document.addEventListener('visibilitychange', this.onVisible);
    const src = this.ctx.createMediaStreamSource(this.stream);
    // Capture tap: an AudioWorklet where the browser allows one. Safari refuses worklet modules from blob: URLs on
    // pages opened as a local file ("Cross-origin script load denied"), so fall back to a ScriptProcessorNode there.
    let worklet = false;
    if (this.ctx.audioWorklet) {
      const url = workerUrl(WORKLET_SRC);
      try { await this.ctx.audioWorklet.addModule(url); worklet = true; } catch { /* use the fallback below */ } finally { URL.revokeObjectURL(url); }
    }
    const ch = new MessageChannel();
    if (worklet) {
      const node = new AudioWorkletNode(this.ctx, 'qvl-tap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit' });
      node.port.postMessage({ port: ch.port1 }, [ch.port1]); this.node = node;
    } else {
      const sp = this.ctx.createScriptProcessor(2048, 1, 1); const out = ch.port1;
      sp.onaudioprocess = e => { const c = e.inputBuffer.getChannelData(0).slice(); out.postMessage(c, [c.buffer]); };
      this.node = sp;
    }
    // keep the node in the rendered graph through a muted gain (some engines skip nodes with no path to the destination)
    const mute = this.ctx.createGain(); mute.gain.value = 0; this.node.connect(mute); mute.connect(this.ctx.destination);
    liveUrl ??= workerUrl(LIVE_WORKER_SRC);
    this.worker = new Worker(liveUrl);
    this.worker.onmessage = e => { if (e.data.type === 'live') this.onUpdate(e.data as LiveUpdate); };
    this.worker.postMessage({ type: 'init', port: ch.port2, inRate: this.sampleRate, ref, thresholdCents: opts.thresholdCents, fmin: opts.fmin, fmax: opts.fmax }, [ch.port2]);
    src.connect(this.node); this.startedAt = performance.now();
  }

  /** Stops capture and returns the recorded audio at the device sample rate. */
  async stop(): Promise<{ samples: Float32Array; sampleRate: number }> {
    this.stream?.getTracks().forEach(t => { t.onended = t.onmute = t.onunmute = null; t.stop(); });
    if (this.ctx) this.ctx.onstatechange = null; if (this.onVisible) document.removeEventListener('visibilitychange', this.onVisible); this.onVisible = null; this.node?.disconnect(); if (this.node instanceof ScriptProcessorNode) this.node.onaudioprocess = null;
    const w = this.worker; const sr = this.sampleRate;
    const samples = await new Promise<Float32Array>(res => {
      if (!w) return res(new Float32Array(0));
      const prev = w.onmessage; w.onmessage = e => { if (e.data.type === 'audio') res(e.data.samples); else (prev as any)?.(e); };
      w.postMessage({ type: 'stop' });
    });
    w?.terminate(); await this.ctx?.close().catch(() => {});
    this.ctx = null; this.worker = null; this.node = null; this.stream = null;
    return { samples, sampleRate: sr };
  }
}

// ------------------------------------------------------------------ URL import
/** Sites whose links are web pages, not media files: their audio is fetched by the local helper (serve.mjs + yt-dlp). */
const PAGE_HOSTS = /(^|\.)(youtube\.com|youtu\.be|instagram\.com|tiktok\.com|facebook\.com|fb\.watch|x\.com|twitter\.com|soundcloud\.com|vimeo\.com)$/i;
/** DRM-protected streaming: no tool can legitimately extract the audio. */
const DRM_HOSTS = /(^|\.)spotify\.com$/i;
const HELPER_PATH = 'api/media';

export class UrlImportError extends Error {}
class HelperUnavailableError extends UrlImportError {}

const helperHint = (site: string) => location.protocol === 'file:'
  ? `To import ${site} links, start the app with "npm start" and open http://localhost:8080. Opened as a local file, the app can't reach the helper that fetches them.`
  : `${site} links are fetched by the app's local helper, which isn't running here. Start the app with "npm start" (it needs yt-dlp) and open http://localhost:8080, or download the recording and choose the file instead.`;

async function readBody(res: Response, name: string, type: string, onProgress?: (f: number) => void): Promise<File> {
  const total = +(res.headers.get('content-length') || 0); const chunks: Uint8Array[] = []; let got = 0;
  const reader = res.body?.getReader();
  if (reader) { for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.length; if (total) onProgress?.(got / total); } }
  else { chunks.push(new Uint8Array(await res.arrayBuffer())); }
  return new File(chunks as BlobPart[], name, { type });
}

/** Asks the local helper (serve.mjs) to download the audio of a page link with yt-dlp on this computer. */
async function fetchViaHelper(url: URL, onProgress?: (f: number) => void): Promise<File> {
  const site = url.hostname.replace(/^www\./, '');
  if (location.protocol === 'file:') throw new HelperUnavailableError(helperHint(site));
  let res: Response;
  try { res = await fetch(`${HELPER_PATH}?url=${encodeURIComponent(url.href)}`, { credentials: 'same-origin', cache: 'no-store' }); }
  catch { throw new HelperUnavailableError(helperHint(site)); }
  if (res.headers.get('x-qvl-helper') !== '1') throw new HelperUnavailableError(helperHint(site));
  if (!res.ok) throw new UrlImportError((await res.text().catch(() => '')) || `The fetch helper failed (${res.status}).`);
  const ext = res.headers.get('x-qvl-ext') || 'm4a';
  let title = site; try { title = decodeURIComponent(res.headers.get('x-qvl-title') || '') || site; } catch { /* keep the site name */ }
  return readBody(res, `${title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || site}.${ext}`, (res.headers.get('content-type') || '').split(';')[0].trim(), onProgress);
}

/**
 * Imports a link. Direct media files are downloaded by the browser; YouTube and other page links,
 * and direct links whose site blocks browser downloads, go through the local yt-dlp helper.
 */
export async function fetchMediaUrl(raw: string, onProgress?: (f: number) => void): Promise<File> {
  let url: URL;
  try { url = new URL(raw.trim()); } catch { throw new UrlImportError('That does not look like a web address. Paste a full link starting with https://'); }
  if (!/^https?:$/.test(url.protocol)) throw new UrlImportError('Only http(s) links can be imported.');
  if (DRM_HOSTS.test(url.hostname)) throw new UrlImportError(`${url.hostname.replace(/^www\./, '')} audio is copy-protected and can't be extracted. Use a YouTube link or a recording file instead.`);
  if (!navigator.onLine) throw new UrlImportError('You are offline, so links cannot be fetched. Choose a file from your device instead.');
  if (PAGE_HOSTS.test(url.hostname)) return fetchViaHelper(url, onProgress);

  // a direct link: try the browser first, then the helper if the site blocks the browser or the link is a page
  const viaHelper = async (direct: string) => {
    try { return await fetchViaHelper(url, onProgress); }
    catch (e) { throw e instanceof HelperUnavailableError ? new UrlImportError(direct) : e; }
  };
  let res: Response;
  try { res = await fetch(url.href, { mode: 'cors', credentials: 'omit' }); }
  catch { return viaHelper('This site does not allow the browser to download its media directly (or it could not be reached). Download the file and choose it from your device instead.'); }
  if (!res.ok) throw new UrlImportError(`The site answered with an error (${res.status}). Check the link, or download the file and choose it from your device.`);
  const type = (res.headers.get('content-type') || '').split(';')[0].trim();
  if (type.startsWith('text/html')) return viaHelper('That link opens a web page, not an audio or video file. Use a direct link to the media file, or download it and choose it from your device.');
  const name = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() || 'recording');
  return readBody(res, name, type, onProgress);
}

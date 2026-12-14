/// <reference lib="webworker" />
import { LiveFeedback, LivePitchTracker, OnlineAligner, RefTrack, StreamResampler, LiveFrame, AlignedPoint, Feedback } from '../dsp/live';

const ctx = self as unknown as DedicatedWorkerGlobalScope;
let resampler: StreamResampler | null = null, tracker: LivePitchTracker | null = null;
let aligner: OnlineAligner | null = null, feedback: LiveFeedback | null = null;
let chunks: Float32Array[] = []; let frames: LiveFrame[] = []; let points: AlignedPoint[] = []; let fb: Feedback | null = null;
let wave: Float32Array | null = null; let lastPost = 0; let running = false; let peak = 0;

function flush(force = false) {
  const now = performance.now();
  if (!force && now - lastPost < 40) return;
  lastPost = now;
  ctx.postMessage({ type: 'live', frames, points, feedback: fb, wave, peak, position: aligner?.position ?? null, userMedianHz: aligner?.userMedianHz ?? NaN, noiseFloorDb: tracker?.noiseFloorDb ?? NaN });
  frames = []; points = []; fb = null; peak = 0;
}

ctx.onmessage = (e: MessageEvent) => {
  const m = e.data;
  if (m.type === 'init') {
    resampler = new StreamResampler(m.inRate, 16000); tracker = new LivePitchTracker(16000, m.fmin ?? 60, m.fmax ?? 900);
    const ref: RefTrack | null = m.ref; aligner = ref ? new OnlineAligner(ref) : null;
    feedback = ref ? new LiveFeedback(ref, 3, m.thresholdCents ?? 100) : null; chunks = []; running = true;
    const port: MessagePort = m.port;
    port.onmessage = (ev: MessageEvent<Float32Array>) => {
      if (!running) return;
      const x = ev.data; chunks.push(x);
      for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > peak) peak = a; }
      wave = x;
      const fr = tracker!.push(resampler!.process(x)); frames.push(...fr);
      if (aligner) {
        const p = aligner.push(fr); points.push(...p); feedback!.pushFrames(fr);
        const f = feedback!.push(p); if (f) fb = f;
      }
      flush();
    };
  } else if (m.type === 'stop') {
    running = false; flush(true);
    const n = chunks.reduce((a, c) => a + c.length, 0); const out = new Float32Array(n); let k = 0;
    for (const c of chunks) { out.set(c, k); k += c.length; } chunks = [];
    ctx.postMessage({ type: 'audio', samples: out }, [out.buffer]);
  }
};

/// <reference lib="webworker" />
import { analyzeSignal } from '../dsp/analyze';
import { compareAnalyses } from '../dsp/compare';
import { coach } from '../dsp/coach';
import { Analysis } from '../dsp/types';

const ctx = self as unknown as DedicatedWorkerGlobalScope;

function transferables(a: Analysis): Transferable[] {
  const t: Transferable[] = [a.frames.f0.buffer, a.frames.conf.buffer, a.frames.rmsDb.buffer, a.peaks.min.buffer, a.peaks.max.buffer];
  if (a.spectrogram) t.push(a.spectrogram.data.buffer);
  return t;
}

ctx.onmessage = (e: MessageEvent) => {
  const msg = e.data;
  try {
    if (msg.type === 'analyze') {
      let last = 0;
      const a = analyzeSignal(msg.samples, msg.source, msg.config, (stage, fraction) => {
        const now = Date.now(); if (now - last > 120 || fraction >= 1) { last = now; ctx.postMessage({ type: 'progress', stage, fraction }); }
      });
      ctx.postMessage({ type: 'done', analysis: a }, transferables(a));
    } else if (msg.type === 'compare') {
      ctx.postMessage({ type: 'progress', stage: 'Aligning (DTW)', fraction: 0.2 });
      const cmp = compareAnalyses(msg.ref, msg.user, msg.options);
      ctx.postMessage({ type: 'progress', stage: 'Generating coaching', fraction: 0.9 });
      const c = coach(msg.ref, msg.user, cmp);
      ctx.postMessage({ type: 'done', comparison: cmp, coach: c });
    }
  } catch (err) {
    ctx.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};

import React, { useEffect, useRef, useState } from 'react';
import { LiveSession, MicPermissionError } from '../../audio/audio';
import { MicIssue, MicMonitor } from '../../audio/quality';

const SECONDS = 5;

/** A five-second microphone check before recording: a live level meter, then a plain verdict. Nothing is kept. */
export function MicCheck({ fmin, fmax, onDone }: { fmin: number; fmax: number; onDone: (granted: boolean) => void }) {
  const [state, setState] = useState<'idle' | 'running' | 'done' | 'error'>('idle');
  const [level, setLevel] = useState(0); const [left, setLeft] = useState(SECONDS);
  const [result, setResult] = useState<{ issues: MicIssue[]; voicedDb: number; noiseDb: number } | null>(null); const [err, setErr] = useState<string | null>(null);
  const sess = useRef<LiveSession | null>(null);
  useEffect(() => () => { void sess.current?.stop(); }, []);
  const run = async () => {
    setState('running'); setResult(null); setErr(null); setLeft(SECONDS);
    const mon = new MicMonitor(); const t0 = performance.now();
    const s = new LiveSession(u => {
      mon.push(u.frames, u.peak, u.noiseFloorDb);
      const last = u.frames[u.frames.length - 1]; if (last) setLevel(Math.max(0, Math.min(1, (last.rmsDb + 70) / 60)));
      setLeft(Math.max(0, Math.ceil(SECONDS - (performance.now() - t0) / 1000)));
    }, e => mon.event(e));
    try { await s.start(null, { thresholdCents: 100, fmin, fmax }); sess.current = s; }
    catch (e: any) { setState('error'); setErr(e instanceof MicPermissionError ? e.message : `The microphone could not be opened (${e?.message || e}).`); onDone(false); return; }
    await new Promise(r => setTimeout(r, SECONDS * 1000));
    await s.stop(); sess.current = null;
    const sum = mon.summary(); setResult({ issues: mon.issues(), voicedDb: sum.voicedDb, noiseDb: sum.noiseDb }); setState('done'); onDone(true);
  };
  return (
    <div className="mic-check" data-testid="mic-check-panel">
      {state === 'idle' && <button className="text-btn" onClick={() => void run()} data-testid="mic-check">Check microphone</button>}
      {state === 'running' && <div className="mc-run" role="status" aria-live="polite">
        <span>Say a long “aa” at your reciting volume… {left}s</span>
        <span className="mc-meter" aria-hidden><i style={{ width: `${level * 100}%` }} /></span>
      </div>}
      {state === 'done' && result && <div className="mc-result" role="status" data-testid="mic-check-result">
        {result.issues.length ? result.issues.map(i => <p key={i.kind}>{i.text}</p>)
          : Number.isFinite(result.voicedDb) ? <p className="ok">✓ Your microphone sounds good{Number.isFinite(result.noiseDb) && result.voicedDb - result.noiseDb >= 25 ? ': your voice stands out clearly from the background' : ''}.</p>
          : <p>No voice was heard. Say a long “aa” during the check, or check that the right microphone is selected.</p>}
        <button className="text-btn" onClick={() => void run()}>Check again</button>
      </div>}
      {state === 'error' && <p className="mc-err">{err} <button className="text-btn" onClick={() => setState('idle')}>OK</button></p>}
    </div>
  );
}

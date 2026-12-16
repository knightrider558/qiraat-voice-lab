import React from 'react';
import type { Phrase } from '../../dsp/types';
import type { PhraseVerdict } from '../../dsp/insights';
import { clock } from '../../dsp/insights';
import type { Attempt } from '../../dsp/progress';
import { phraseHistory, progressNotes } from '../../dsp/progress';
import type { Span } from './VoiceRibbon';

/** The phrase whose span the selection covers (≥ 80 % overlap both ways), or -1 for a free selection. */
export function phraseOf(phrases: Phrase[], s: Span | null): number {
  if (!s) return -1;
  return phrases.findIndex(p => { const o = Math.min(p.end, s.t1) - Math.max(p.start, s.t0); return o >= 0.8 * (p.end - p.start) && o >= 0.8 * (s.t1 - s.t0); });
}

export interface PhraseActions {
  select: (s: Span) => void; ref: () => void; slow: () => void; loop: () => void; mine: (() => void) | null; both: (() => void) | null;
  record: () => void; bookmark: () => void; exclude: (() => void) | null; openAttempt: (sessionId: string) => void; close: () => void;
}

const VERDICT_TEXT: Record<PhraseVerdict['verdict'], string> = {
  close: 'Close to the reciter', work: 'Worth practising', na: 'Not enough clear voice to compare',
  uncertain: 'Not judged: the alignment is uncertain', 'left-out': 'Left out of this comparison',
};

export function PhrasePanel({ phrases, sel, verdict, mode, attempts, bookmarked, looping, act }: {
  phrases: Phrase[]; sel: Span; verdict: PhraseVerdict | null; mode: 'relative' | 'absolute'; attempts: Attempt[]; bookmarked: boolean; looping: boolean;
  act: PhraseActions;
}) {
  const i = phraseOf(phrases, sel); const n = phrases.length;
  const go = (k: number) => { const p = phrases[k]; if (p) act.select({ t0: p.start, t1: p.end }); };
  // for a free selection, step to the phrases either side of it
  const prev = i >= 0 ? i - 1 : phrases.reduce((b, p, k) => (p.end <= sel.t0 + 0.05 ? k : b), -1);
  const next = i >= 0 ? i + 1 : phrases.findIndex(p => p.start >= sel.t1 - 0.05);
  const hist = i >= 0 ? phraseHistory(attempts, i) : []; const notes = i >= 0 ? progressNotes(attempts, i) : [];
  return (
    <div className="phrase-panel" data-testid="phrase-panel" aria-label="Practise this part">
      <div className="pp-head">
        <button className="icon-btn" onClick={() => go(prev)} disabled={prev < 0} aria-label="Previous phrase" data-testid="phrase-prev">‹</button>
        <div className="pp-title">
          <b data-testid="phrase-title">{i >= 0 ? `Phrase ${i + 1} of ${n}` : 'Selected part'}</b>
          <span>{clock(sel.t0)}–{clock(sel.t1)} · {(sel.t1 - sel.t0).toFixed(1)} s</span>
        </div>
        <button className="icon-btn" onClick={() => go(next)} disabled={next < 0 || next >= n} aria-label="Next phrase" data-testid="phrase-next">›</button>
        <span className="spacer" />
        <button className={`chip-btn ${bookmarked ? 'on' : ''}`} onClick={act.bookmark} aria-pressed={bookmarked} data-testid="bookmark" title="Keep a list of the passages you find difficult">{bookmarked ? '★ Marked difficult' : '☆ Mark as difficult'}</button>
        <button className="x" onClick={act.close} aria-label="Stop practising this part" data-testid="phrase-close" title="Back to the whole recitation">×</button>
      </div>
      <div className="pp-actions">
        <button className="pill" onClick={act.ref} data-testid="pp-ref">▶ Reciter</button>
        <button className="ghost-btn" onClick={act.slow} title="Loop the reciter at 0.75× speed (pitch unchanged)" data-testid="pp-slow">Slow loop</button>
        <button className={`ghost-btn ${looping ? 'on' : ''}`} onClick={act.loop} aria-pressed={looping}>Repeat</button>
        {act.mine && <button className="ghost-btn" onClick={act.mine} data-testid="pp-mine">▶ Mine</button>}
        {act.both && <button className="ghost-btn" onClick={act.both}>Reciter, then me</button>}
        <button className="ghost-btn rec" onClick={act.record} data-testid="pp-record"><i className="rm-dot-sm" />Record this part</button>
      </div>
      {verdict && <div className={`pp-verdict v-${verdict.verdict}`} data-testid="phrase-verdict">
        <span className="pv-mark" aria-hidden>{verdict.verdict === 'close' ? '✓' : verdict.verdict === 'work' ? '!' : '?'}</span>
        <span><b>{VERDICT_TEXT[verdict.verdict]}</b>
          {(verdict.verdict === 'close' || verdict.verdict === 'work') && Number.isFinite(verdict.maeCents) && <> · about {Math.round(verdict.maeCents)}¢ from the reciter's {mode === 'absolute' ? 'actual pitch' : 'melody'} on average</>}
          {verdict.confidence && verdict.verdict !== 'left-out' && verdict.verdict !== 'na' && <small>Alignment confidence: {verdict.confidence}{verdict.reasons.length ? ` (${verdict.reasons.join('; ')})` : ''}</small>}
        </span>
        {act.exclude && <button className="text-btn" onClick={act.exclude} data-testid="exclude-phrase" title="If the alignment is clearly wrong here, leave this phrase out of the results">{verdict.verdict === 'left-out' ? 'Include it again' : 'Alignment looks wrong? Leave it out'}</button>}
      </div>}
      {i >= 0 && hist.length > 0 && <div className="pp-history" data-testid="phrase-history">
        <span className="pp-label">Your attempts</span>
        {hist.slice(-6).map(h => <button key={h.sessionId} className={`time-chip v-${h.verdict}`} onClick={() => act.openAttempt(h.sessionId)} title="Open this take">
          {new Date(h.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} · {Math.round(h.maeCents)}¢</button>)}
        <small>melody-shape difference; lower is closer</small>
      </div>}
      {notes.map(nt => <p key={nt.text} className={`pp-note ${nt.kind}`}>{nt.text}</p>)}
    </div>
  );
}

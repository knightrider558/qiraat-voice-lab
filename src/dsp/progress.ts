// Learning history: how each phrase went across takes, and the few statements the takes actually support.
// Pure data in, plain sentences out; nothing is said unless enough measured attempts back it.

export interface PhraseResult {
  index: number;                  // reference phrase, numbered as on the chart
  verdict: 'close' | 'work' | 'na' | 'uncertain' | 'left-out';
  maeCents: number;               // melody-shape difference (relative view), mean over the phrase
  higher: boolean; lower: boolean; // a higher / lower region was marked inside it
}
export interface Attempt { sessionId: string; at: number; sectionKey: string; pct: number | null; phrases: PhraseResult[]; }

/** Attempts are comparable when they cover the same part of the recitation (to the nearest half second). */
export const sectionKey = (s: { start: number; end: number } | null) => (s ? `${Math.round(s.start * 2) / 2}-${Math.round(s.end * 2) / 2}` : 'all');

const measured = (r: PhraseResult | undefined): r is PhraseResult => !!r && (r.verdict === 'close' || r.verdict === 'work') && Number.isFinite(r.maeCents);

/** Every measured attempt at one phrase, oldest first. */
export function phraseHistory(attempts: Attempt[], index: number): { sessionId: string; at: number; maeCents: number; verdict: PhraseResult['verdict'] }[] {
  return [...attempts].sort((a, b) => a.at - b.at).flatMap(a => { const r = a.phrases.find(p => p.index === index); return measured(r) ? [{ sessionId: a.sessionId, at: a.at, maeCents: r.maeCents, verdict: r.verdict }] : []; });
}

export interface ProgressNote { kind: 'better' | 'worse' | 'pattern' | 'overall'; phrase: number | null; text: string; }

/** Minimum change (cents) over the last three attempts before a trend is mentioned: a quarter of a semitone. */
export const TREND_CENTS = 25;

export function progressNotes(attempts: Attempt[], phrase?: number): ProgressNote[] {
  const out: ProgressNote[] = [];
  const indices = phrase != null ? [phrase] : [...new Set(attempts.flatMap(a => a.phrases.map(p => p.index)))].sort((a, b) => a - b);
  for (const i of indices) {
    const h = phraseHistory(attempts, i).slice(-3);
    if (h.length === 3) {
      const [a, b, c] = h.map(x => x.maeCents);
      if (c <= a - TREND_CENTS && b <= a + 10 && c <= b + 10) out.push({ kind: 'better', phrase: i, text: `Phrase ${i + 1}: your melody has come closer to the reciter's over your last three attempts (from about ${Math.round(a)}¢ to ${Math.round(c)}¢ apart on average).` });
      else if (c >= a + TREND_CENTS && b >= a - 10 && c >= b - 10) out.push({ kind: 'worse', phrase: i, text: `Phrase ${i + 1}: your last three attempts moved further from the reciter's melody (from about ${Math.round(a)}¢ to ${Math.round(c)}¢ apart). Listening to it again before the next take may help.` });
    }
    // a recurring direction: the same kind of difference in most recent attempts at this phrase
    const recent = [...attempts].sort((x, y) => x.at - y.at).map(a => a.phrases.find(p => p.index === i)).filter(measured).slice(-5);
    if (recent.length >= 3) {
      for (const dir of ['lower', 'higher'] as const) {
        const n = recent.filter(r => r[dir]).length;
        if (n >= 3 && n / recent.length >= 0.6) out.push({ kind: 'pattern', phrase: i, text: `Phrase ${i + 1}: in ${n} of your last ${recent.length} attempts your pitch sat ${dir} than the reciter's melody at the same point.` });
      }
    }
  }
  if (phrase == null) {
    // the share of close phrases, only across takes of the same part of the recitation
    const groups = new Map<string, Attempt[]>(); for (const a of attempts) if (a.pct != null) groups.set(a.sectionKey, [...(groups.get(a.sectionKey) ?? []), a]);
    for (const g of groups.values()) {
      const last = g.sort((a, b) => a.at - b.at).slice(-3); if (last.length < 3) continue;
      const [a, b, c] = last.map(x => x.pct!);
      if (c >= a + 10 && b >= a - 5 && c >= b - 5) out.push({ kind: 'overall', phrase: null, text: `Over your last three takes of this passage, the share of phrases close to the reciter rose from ${a}% to ${c}%.` });
    }
  }
  return out;
}

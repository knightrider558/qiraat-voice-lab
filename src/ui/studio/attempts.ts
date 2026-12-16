import { useEffect, useRef, useState } from 'react';
import type { Analysis } from '../../dsp/types';
import { reviewTake } from '../../dsp/insights';
import { Attempt, sectionKey } from '../../dsp/progress';
import { db, Profile, Session } from '../../store/db';

const keyOf = (s: Session) => `${s.id}:${(s.excluded ?? []).join(',')}`;

/** Each saved take of this voice as a measured attempt (melody-shape view), computed once per take and kept. */
export function useAttempts(A: Analysis, sessions: Session[]): Attempt[] {
  const cache = useRef(new Map<string, Attempt | null>()); const [list, setList] = useState<Attempt[]>([]);
  useEffect(() => {
    let off = false;
    void (async () => {
      for (const s of sessions) {
        const k = keyOf(s); if (cache.current.has(k)) continue;
        const u = await db.get<Profile>('profiles', s.userId).catch(() => undefined); if (off) return;
        let at: Attempt | null = null;
        try {
          if (u) {
            const R = reviewTake(A, u.analysis, s.comparison, { excluded: s.excluded });
            const has = (kind: 'higher' | 'lower', t0: number, t1: number) => R.insights.some(x => x.kind === kind && x.t0 < t1 && t0 < x.t1);
            at = { sessionId: s.id, at: s.createdAt, sectionKey: sectionKey(s.section), pct: R.summary.score?.pct ?? null,
              phrases: R.verdicts.map(v => ({ index: v.index, verdict: v.verdict, maeCents: v.maeCents, higher: has('higher', v.t0, v.t1), lower: has('lower', v.t0, v.t1) })) };
          }
        } catch { /* a take that cannot be measured is simply left out */ }
        cache.current.set(k, at);
        await new Promise(r => setTimeout(r, 0)); // keep the page responsive between takes
      }
      if (!off) setList(sessions.map(s => cache.current.get(keyOf(s))).filter((a): a is Attempt => !!a));
    })();
    return () => { off = true; };
  }, [A, sessions]);
  return list;
}

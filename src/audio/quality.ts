// Recording quality assistant: watches the microphone while recording (or during a microphone check) and says, in
// plain words, when the recording itself gets in the way: too quiet, clipping, a noisy room, no sound at all, or the
// microphone going away. It is about the recording, never about the recitation, and it never stops a take.

export type MicIssueKind = 'silent' | 'clipping' | 'low' | 'noisy' | 'disconnected' | 'interrupted';
export interface MicIssue { kind: MicIssueKind; text: string; }
export interface MicFrame { t: number; hz: number; rmsDb: number; }

export const MIC_TEXT: Record<MicIssueKind, string> = {
  silent: 'No sound is reaching the microphone. Check that it is connected, not muted, and that this browser is using the right one.',
  clipping: 'Your voice is too loud for the microphone and is being cut off (clipping). Move back a little or lower the input level.',
  low: 'Your microphone level is low. Move a little closer (about a hand-span away) or raise the input level.',
  noisy: 'There is a lot of background sound. A quieter room will make your pitch easier to measure.',
  disconnected: 'The microphone stopped (it was unplugged or taken by another app). What was recorded so far is kept: stop to analyse it, or record again.',
  interrupted: 'Recording was interrupted (another app, a call or the screen locking took the audio). What was recorded so far is kept: stop to analyse it, or record again.',
};

/** Levels in dBFS. Speech recorded at a sensible distance sits around −30…−15 dBFS RMS on voiced frames. */
export const MIC_LIMITS = { silentDb: -70, lowDb: -45, clipPeak: 0.985, noiseFloorDb: -48, minSnrDb: 15 };

export class MicMonitor {
  private frames: MicFrame[] = []; private clips: number[] = []; private noise = NaN; private t = 0; private hard: MicIssueKind | null = null;
  private since = new Map<MicIssueKind, number>(); // when each condition was last seen, for a short hold so messages don't flicker

  /** Frames from the live tracker, the peak sample of the update (0…1) and the tracker's noise-floor estimate. */
  push(frames: MicFrame[], peak: number, noiseFloorDb: number) {
    for (const f of frames) this.frames.push(f);
    if (frames.length) this.t = frames[frames.length - 1].t;
    const cut = this.t - 5; while (this.frames.length && this.frames[0].t < cut) this.frames.shift();
    if (peak >= MIC_LIMITS.clipPeak) this.clips.push(this.t);
    while (this.clips.length && this.clips[0] < this.t - 2) this.clips.shift();
    if (Number.isFinite(noiseFloorDb)) this.noise = noiseFloorDb;
  }
  /** The microphone track ended or the audio context was interrupted (from LiveSession). */
  event(kind: 'disconnected' | 'interrupted' | 'resumed') { this.hard = kind === 'resumed' ? null : kind; if (kind === 'resumed') { this.since.delete('disconnected'); this.since.delete('interrupted'); } }

  issues(): MicIssue[] {
    const out: MicIssueKind[] = []; const t = this.t;
    if (this.hard) out.push(this.hard);
    const recent = this.frames.filter(f => f.t >= t - 2.5);
    const voiced = this.frames.filter(f => f.t >= t - 4 && Number.isFinite(f.hz)).map(f => f.rmsDb).sort((a, b) => a - b);
    const voicedLevel = voiced.length ? voiced[voiced.length >> 1] : NaN;
    if (t >= 1.5 && recent.length >= 100 && recent.every(f => f.rmsDb < MIC_LIMITS.silentDb)) out.push('silent');
    if (this.clips.length >= 3) out.push('clipping');
    if (voiced.length >= 100 && voicedLevel < MIC_LIMITS.lowDb) out.push('low');
    if (t >= 3 && Number.isFinite(this.noise) && this.noise > MIC_LIMITS.noiseFloorDb && (!Number.isFinite(voicedLevel) || voicedLevel - this.noise < MIC_LIMITS.minSnrDb)) out.push('noisy');
    for (const k of out) this.since.set(k, t);
    // keep a message up for 2 s after its condition clears
    const held = [...this.since.entries()].filter(([k, at]) => t - at <= 2 || out.includes(k)).map(([k]) => k);
    const order: MicIssueKind[] = ['disconnected', 'interrupted', 'silent', 'clipping', 'low', 'noisy'];
    return order.filter(k => held.includes(k)).map(k => ({ kind: k, text: MIC_TEXT[k] }));
  }

  /** A short verdict for the microphone check: the typical voiced level and background, and whether they are fine. */
  summary(): { voicedDb: number; noiseDb: number; ok: boolean } {
    const voiced = this.frames.filter(f => Number.isFinite(f.hz)).map(f => f.rmsDb).sort((a, b) => a - b);
    const v = voiced.length ? voiced[voiced.length >> 1] : NaN;
    return { voicedDb: v, noiseDb: this.noise, ok: Number.isFinite(v) && this.issues().length === 0 };
  }
}

// Core data model for Qiraat Voice Lab. Everything here is plain data
// (typed arrays + numbers) so it can be posted to workers, stored in
// IndexedDB via structured clone, and serialised to JSON.

export const ANALYSIS_VERSION = 1;

export interface AnalysisConfig {
  sampleRate: number;        // analysis sample rate (audio is resampled to this)
  hopMs: number;             // pitch/energy frame hop
  pitchWindowMs: number;     // YIN integration window
  fminHz: number;
  fmaxHz: number;
  yinThreshold: number;      // absolute threshold on CMNDF
  maxAperiodicity: number;   // frames above this are treated as unvoiced
  minPauseMs: number;        // silence shorter than this does not split a phrase
  specFftSize: number;
  specHopMs: number;
  a4Hz: number;              // tuning reference for note names
}

export const DEFAULT_CONFIG: AnalysisConfig = {
  sampleRate: 16000,
  hopMs: 10,
  pitchWindowMs: 32,
  fminHz: 60,
  fmaxHz: 900,
  yinThreshold: 0.15,
  maxAperiodicity: 0.35,
  minPauseMs: 220,
  specFftSize: 1024,
  specHopMs: 20,
  a4Hz: 440,
};

export interface SourceInfo {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number;
  channels: number;
  analysisSampleRate: number;
  isVideo: boolean;
}

export interface QualityReport {
  peakDb: number;
  rmsDb: number;
  noiseFloorDb: number;
  speechLevelDb: number;
  snrDb: number;
  clippingPct: number;
  silencePct: number;
  voicedPct: number;
  rating: 'good' | 'fair' | 'poor';
  notes: string[];
  /** false when the recording has almost no pauses, so the background level could not be measured (older analyses: absent) */
  backgroundMeasured?: boolean;
  /** median pitch confidence (0–1) over voiced frames: how clearly the pitch could be read */
  pitchClarity?: number;
}

export interface FrameData {
  hopSec: number;
  f0: Float32Array;     // Hz, NaN where unvoiced / unreliable
  conf: Float32Array;   // 0..1 periodicity confidence (1 - aperiodicity)
  rmsDb: Float32Array;  // dBFS
}

export interface Peaks { perSec: number; min: Float32Array; max: Float32Array; }

export interface Spectrogram {
  hopSec: number; binHz: number; bins: number; frames: number;
  dbMin: number; dbMax: number; data: Uint8Array; // frames * bins, row-major by frame
}

export interface NoteEvent {
  start: number; end: number; hz: number; midi: number; // fractional midi
  name: string; octave: number; cents: number; stabilityCents: number; conf: number;
}

export interface Transition {
  from: number; to: number; // indices into notes
  start: number; end: number;
  intervalSemis: number; durationSec: number; velocity: number; // semitones / s
  smooth: boolean;
}

export interface SustainedSegment {
  start: number; end: number; meanHz: number;
  stdCents: number; jitterCents: number; driftCentsPerSec: number; endDropCents: number;
  vibrato: { rateHz: number; extentCents: number } | null;
}

export interface Phrase {
  start: number; end: number; duration: number;
  medianHz: number; rangeSemis: number; meanDb: number; voicedPct: number;
}

export interface Pause { start: number; end: number; duration: number; kind: 'short' | 'breath' | 'section'; }

export interface PitchStats {
  voicedFrames: number;
  min: number; max: number; p2: number; p98: number; p15: number; p85: number;
  mean: number; median: number; rangeSemis: number; robustRangeSemis: number; stdSemis: number;
  histogram: { midiStart: number; counts: number[] }; // 1 bin per semitone
  pitchClass24: number[]; // quarter-tone pitch-class histogram relative to C (exploratory)
}

export interface ControlStats {
  stabilityCents: number;       // median local std over 200 ms windows inside voiced runs
  jitterCents: number;          // median |Δcents| frame-to-frame inside sustained segments
  sustainedCount: number;
  sustainedStdCents: number;    // median std of sustained segments
  endDropCents: number;         // median end-of-segment pitch change (negative = falls)
  transitionCount: number;
  smoothTransitionPct: number;
  medianTransitionVelocity: number;
  vibratoPresentPct: number; vibratoRateHz: number; vibratoExtentCents: number;
  phraseCount: number; phraseMeanSec: number; phraseCv: number;
  pauseCount: number; pauseMeanSec: number; breathPauseCount: number;
}

export interface TimbreStats {
  centroidHz: number; bandwidthHz: number; rolloffHz: number; flatness: number;
  hnrDb: number; brightness: number; // energy fraction above 1.5 kHz
  bandEnergy: { label: string; lo: number; hi: number; pct: number }[];
  dynamicRangeDb: number; loudnessStdDb: number;
}

export interface Confidence { meanVoicedConf: number; level: 'high' | 'medium' | 'low'; reasons: string[]; }

export interface Analysis {
  version: number;
  createdAt: number;
  config: AnalysisConfig;
  source: SourceInfo;
  quality: QualityReport;
  frames: FrameData;
  peaks: Peaks;
  spectrogram: Spectrogram | null;
  pitch: PitchStats;
  notes: NoteEvent[];
  transitions: Transition[];
  sustained: SustainedSegment[];
  phrases: Phrase[];
  pauses: Pause[];
  control: ControlStats;
  timbre: TimbreStats;
  confidence: Confidence;
  processingMs: number;
}

export interface DeviationRegion {
  refStart: number; refEnd: number; userStart: number; userEnd: number;
  meanCents: number; direction: 'higher' | 'lower'; kind: 'relative' | 'absolute';
}

export interface PhraseComparison {
  index: number; refStart: number; refEnd: number; userStart: number; userEnd: number;
  refDuration: number; userDuration: number; durationRatio: number;
  relMaeCents: number; correlation: number; voicedPairs: number;
  refRangeSemis: number; userRangeSemis: number;
}

export interface Metric {
  key: string; label: string; ref: number | null; user: number | null; unit: string;
  diff: number | null; method: string;
}

export interface Comparison {
  createdAt: number;
  section: { start: number; end: number } | null; // reference-time section analysed
  userSection: { start: number; end: number } | null;
  registerOffsetSemis: number;      // user median - ref median
  path: { ref: Float32Array; user: Float32Array }; // aligned times (sec), monotone
  metrics: Metric[];
  relative: { correlation: number; maeCents: number; directionAgreementPct: number; pairs: number };
  absolute: { maeCents: number; medianOffsetCents: number };
  phrases: PhraseComparison[];
  deviations: DeviationRegion[];
  strongest: number[]; weakest: number[]; // phrase indices
  phraseConsistencyCents: number;         // std of per-phrase rel MAE
  methodology: string[];
  limitations: string[];
}

export type RecCategory =
  | 'Pitch control' | 'Vocal range' | 'Pitch stability' | 'Transition smoothness'
  | 'Breath management' | 'Vocal dynamics' | 'Tone and resonance' | 'Phrase consistency'
  | 'Articulation' | 'Recording quality';

export interface Recommendation {
  id: string; category: RecCategory; severity: 'info' | 'minor' | 'important';
  detected: string; where: string; why: string; how: string; exercise: string; target: string;
  at?: { refStart: number; refEnd: number } | null;
}

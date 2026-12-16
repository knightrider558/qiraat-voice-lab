# Qiraat Voice Lab: Architecture

## 1. Overview

A single-page, offline-first web app. There is no account, database server or remote server. The only network calls are link imports: direct media links are fetched by the browser, and YouTube or other page links go through `server/serve.mjs`, an optional local helper that serves `dist/` on localhost and runs yt-dlp on this computer (`GET /api/media?url=…`). The same helper keeps the **library folder** (`/api/library`, below). The build produces **one self-contained `index.html`** (≈500 KB) with all code, workers and styles inlined, plus an optional service worker for installed/PWA use.

```
 File (audio/video) ──► decodeAudioData @16 kHz mono ──► Analysis Worker ──► Analysis ─┐
                                                                                       ├─► IndexedDB (profiles, blobs, sessions)
 Microphone ─► AudioWorklet (tap) ─MessagePort─► Live Worker ──► UI (≈25 fps)          │
                                     │  resample → YIN → online DTW → feedback         │
                                     └─ raw PCM kept ─► WAV ─► Analysis Worker ─► Comparison Worker (DTW + coach)
```

### v2 experience layer
The redesign touched only the UI. `src/dsp/track.ts` builds display tracks (semitones, confidence, loudness, plus the reciter's resting pitches from held-note peaks, a time-at-pitch profile, held-note spans with steadiness and vibrato, note blocks (`noteBlocks`: runs within ±50¢ of their mean that drift < 35¢, from 0.12 s), the high / low voice bounds around the home pitch, and `noteOffset` for scoring a take note by note) and `src/dsp/insights.ts` turns a Comparison into located, plain-language insights (only from measured evidence). `src/ui/studio/` holds the import screen, the Studio state machine (ready → recording → processing → review), the canvas `VoiceRibbon` (rendered imperatively via requestAnimationFrame, with live data read from refs so React does not re-render per audio frame) and the sheets. The v1 detail pages are reused inside "Explore details". Recite-along mode maps capture time to reference time using the moment playback actually started, plus ~100 ms output latency; post-take DTW corrects any residual drift.

## 2. Technology choices

| Concern | Choice | Why |
|---|---|---|
| UI | React 19 + TypeScript | Spec stack; component model suits the 7 sections |
| Bundler | esbuild (Vite was not installable in the build environment) | Fast and simple; inlines workers as strings so the app works from `file://` |
| Styling | Hand-written CSS with design tokens (Tailwind was not installable) | Small, no build-time dependency |
| Pitch | YIN candidates (every CMNDF dip, parabolic interpolation) + Viterbi tracking (pYIN-style); plain YIN (absolute threshold) for the live tracker | Picking the path across frames instead of the first dip under a threshold avoids octave jumps when a harmonic or a period multiple dips lower; aperiodicity gives confidence and HNR |
| Spectral | Radix-2 FFT, Hann-windowed STFT | Standard; no dependencies |
| Alignment | Two-level multiscale DTW with a step penalty, plus an online banded DTW for live use | Handles different tempos; penalty stops DTW hiding wrong notes |
| Charts | Custom Canvas 2D | Long contours (100 k points) and synchronised zoom/pan; same drawing code renders the PNGs in reports |
| Storage | IndexedDB (+ localStorage for settings), JSON export/import | Optional local persistence, no DB server |

## 3. Components

- `src/dsp/`: pure, framework-free signal processing (unit-tested in Node)
  - `yin.ts`, `fft.ts`, `stats.ts`
  - `analyze.ts`: VAD, pitch tracking and cleaning, spectrogram, timbre, phrases and pauses, quality, confidence
  - `notes.ts`: note naming, sustained segments, vibrato, transitions, quarter-tone pitch classes
  - `dtw.ts`, `compare.ts`: alignment, relative and absolute metrics, deviation regions, per-phrase scores
  - `assess.ts`: per-phrase alignment confidence (voicing agreement, tempo against the learner's own pace, longest stall; a take cut off inside a phrase), deviations in the actual-pitch view, and the unrelated-passage check
  - `insights.ts`: markers (what, where, why it may matter, what to do next), phrase verdicts (close / practise / unsure / left out / not enough voice) and the headline, for one comparison view at a time
  - `progress.ts`: evidence-based progress notes across attempts (≥ 3 measured attempts, > 25¢ change, same passage only)
  - `coach.ts`: 10-category recommendations (detected, where, why, how, exercise, target)
  - `live.ts`: streaming resampler, live YIN, online aligner, rate-limited feedback
  - `serialize.ts`: typed-array-safe JSON
- `src/workers/`: analysis/comparison worker and live worker
- `src/audio/audio.ts`: decoding, WAV encoding, worker jobs with cancellation, microphone session (AudioWorklet), microphone loss and audio interruption events
- `src/audio/quality.ts`: recording assistant (silence, low level, clipping, noise, disconnection, interruption), used live and by the microphone check
- `src/audio/checks.ts`: import checks (type, size, length, silence)
- `server/guard.mjs`: the helper fetches from the public web only (loopback, private, link-local and mapped addresses refused; at most two downloads at once)
- `src/store/db.ts`: IndexedDB access, profiles, sessions, settings; mirrors every change to the library folder and runs the start-up sync. Where IndexedDB refuses Blobs (Safari Private Browsing) the audio's bytes are stored instead
- `src/store/disk.ts`: client for the library folder API, and its status (on / off / error) for the UI
- `src/ui/`: App shell, 7 pages, canvas charts, shared components
- `src/ui/theme.ts`: colour themes. Every colour comes from here: pages through `--t-*` CSS variables on `<html>` (the build writes the default theme into `:root`), canvas charts by reading `T` while drawing (their colour tables rebuild on change). The learner's own colours are darkened just enough to stay readable (text 4.5:1, chart lines 3:1, white on buttons 4.5:1). Gradients and glows apply only to themes marked vivid.
- `src/report/report.ts`: self-contained HTML reports with embedded charts

### Library folder

When the page is served by `server/serve.mjs`, the server adds `<meta name="qvl-library">` to `index.html`; only then does the client use the folder (no failed requests from other servers or `file://`). Layout under `~/Documents/Qiraat Voice Lab` (or `QVL_LIBRARY`): `Recitations/<reciter - title> [id].<ext>`, `My takes/<date time> <title> [id].wav`, `data/profiles/<id>.json` (the analysis via `toJSONSafe`, without the spectrogram, which *Re-analyse* recomputes), `data/sessions/<id>.json`, and `data/audio/<audioId>.json` pointing each audio id at its file.

API (localhost, same-origin; writes require the app's own `Origin`): `GET /api/library` lists profiles, sessions and audio ids; `PUT`/`GET`/`DELETE /api/library/profiles/:id`, `…/sessions/:id` (JSON, validated) and `…/audio/:id?name=&kind=reference|take&ext=` (raw bytes up to 1 GB). Writes go to a temporary file and are renamed into place, so a crash never leaves half a file; ids are `[A-Za-z0-9_-]` and file paths are checked to stay inside the folder.

`db.put` / `db.del` write IndexedDB first and then mirror in the background; audio is uploaded when the profile that uses it is saved, so it gets a readable name. Deletions made while the folder is unreachable are queued in localStorage. On start `syncLibrary()` applies queued deletions, restores into IndexedDB any profile or session only the folder has (audio is fetched lazily by `db.getBlob`), and uploads whatever only the browser has.

## 4. Audio pipeline

1. **Decode** locally (`OfflineAudioContext.decodeAudioData`) straight to 16 kHz. Video containers have their audio track extracted the same way. Channels are mixed to mono.
2. **Preprocess**: DC removal; clipping measured on the raw signal; peak-normalise a copy for analysis.
3. **Energy & VAD**: 25 ms RMS every 10 ms; adaptive threshold (noise floor p10 / speech level p90, capped at level−18 dB) with hysteresis and hangover.
4. **F0**: YIN CMNDF, 32 ms window, 10 ms hop, 60–900 Hz, only on active frames; every dip is a candidate. Octave check by harmonics (`dropSubharmonics`): when a reading lo and one at 2×, 3× or 4× lo fit about equally well, the energy at the multiples of lo that are not multiples of k is measured (Goertzel, 64 ms Hann); more than 24 dB below the rest means lo is a sub-harmonic and it is removed. This catches quick, light high ornaments (few harmonics, so twice the period fits as well) that used to be drawn an octave low; real low notes keep their odd harmonics. A frame is unvoiced if its best aperiodicity > 0.35. Viterbi decoding (`decodePitch`) picks one candidate per frame, weighing aperiodicity, a sub-harmonic penalty, pitch continuity (an octave jump between frames costs ≈32 nats, also across consonant gaps up to 150 ms), a soft prior on the voice's median register, and a cost for leaving a ragged frame out. A leap up to (or back down from) a reading the harmonics confirmed costs at most 4, so a confirmed flick is followed instead of skipped.
5. **Cleaning**: voicing hysteresis keeps fast slides (≤ 120 ms runs measured with a looser threshold that continue smoothly from both sides); short fragments (< 120 ms) more than 7 st from both neighbours are moved an octave onto the nearer neighbour or dropped, unless they lie above it and the harmonics confirmed them; islands of voice cut off by pauses or a jump (≤ 1 s) lying well below the voice around them (2.5 s either side) are multiplied by 2, or by 3, when that lands inside its range (reverberant recordings can lock YIN onto ½ or ⅓ of the pitch for a whole island), and stray blips far from it are dropped (not confirmed high ones); remove voiced runs shorter than 40 ms; 3-point median. **Gaps are never interpolated.**
6. **Spectrogram**: STFT 1024 / 20 ms hop, stored as 8-bit dB. Centroid, bandwidth, 85% roll-off, flatness, band energies and brightness are computed on voiced frames only.
7. **Structure**: sustained segments (≥250 ms within ±60 ¢) → notes (only if confidence ≥ 0.6) → transitions; phrases and pauses from VAD.
8. **Comparison**: crop the reference section and trim the user's silence; features = semitones from each voice's own median + z-scored loudness; DTW (step penalty 0.8). Measurements are then taken along the path: relative MAE, correlation, direction agreement, absolute offset, deviation regions, and per-phrase scores.

## 5. Data model (abridged)

```ts
Profile  { id, kind: 'reference'|'user', name, title, category, notes, maqamLabel, transcript,
           transcriptMap, sectionNames, audioId, analysis: Analysis }
Analysis { config, source, quality, frames{f0,conf,rmsDb}, peaks, spectrogram, pitch, notes,
           transitions, sustained, phrases, pauses, control, timbre, confidence, processingMs }
Session  { refId, userId, section, comparison: Comparison, coach: { recommendations, strengths } }
```
Every Analysis stores the exact config and source info it was produced with (traceability).

## 6. Milestones (all implemented)

1. Foundation: shell, import, decoding (audio + video), waveform
2. Voice analysis: F0, notes, contour, spectrogram, characteristics
3. Reference library: multiple profiles, edit, categories, JSON export/import, reports
4. Recording studio: AudioWorklet capture, live YIN, live waveform and contour
5. Comparison engine: DTW, relative/absolute modes, deviations, phrase table, reports
6. Improvement coach: recommendations, dashboard history, most-improved, next exercise
7. Offline and quality: service worker, single-file build, unit tests, E2E tests

## 7. Technical limitations

- **Tajweed, makharij and articulation are not assessed.** The Articulation category says so explicitly.
- **Maqam is never auto-classified.** An exploratory quarter-tone histogram and an expert label field are provided instead.
- YIN can still fail on very breathy, reverberant or polyphonic audio (e.g. background music or echo-heavy mosque recordings). Such frames are dropped, which lowers the confidence rating.
- Timbre metrics depend strongly on microphone and room; compare like with like.
- Whole-file decoding keeps the recording in memory (≈230 MB for 60 minutes at 16 kHz). Recordings up to about 30 minutes are comfortable on phones.
- Video decoding depends on the browser's codecs (H.264/AAC everywhere; WebM/Opus not in older Safari).
- The service worker needs http(s) or localhost. Opened as a `file://`, the single HTML file is already fully offline.
- Microphone access needs https, localhost or `file://` in Chromium. iOS Safari needs a user tap and may change the sample rate.
- Live alignment is an online approximation; the post-take DTW comparison is the authoritative one.
- Alignment confidence uses fixed thresholds (voicing agreement 0.5 / 0.7, tempo within ×0.5–2 / ×0.67–1.5 of the learner's own pace, stalls of 0.35 / 0.6 s) chosen on synthetic takes and one real recitation; they need checking on more real recordings.
- The only manual alignment correction is leaving a phrase out; phrase boundaries cannot be moved by hand.
- Phrases are split at real breaks only: silences, breaths with no pitch (≥ 0.3 s, ≥ 6 dB quieter), and, for phrases over 8 s, the longest breaks in pitch. A recitation with no breaks at all stays one phrase.
- The recording quality rating uses the background level only when the recording has pauses; otherwise it goes by how clearly the pitch could be read.
- The JSON backup does not include audio; the library folder (npm start) does.
